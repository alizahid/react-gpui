//! Panels in a row or a column, with a handle between each two. It goes by the rules of
//! gpui-base's `ResizablePanelGroup` and has none of its code: that one draws the handles itself,
//! inside the panels, and knows a panel by its place among them.

use std::{cell::RefCell, collections::HashMap, rc::Rc};

use gpui_base::{ElementExt, PANEL_MIN_SIZE};
use react_gpui::{
    Json, Node,
    gpui::{
        AccessibleAction, Along, AnyElement, App, Axis, CursorStyle, DefiniteLength,
        InteractiveElement, IntoElement, MouseButton, MouseMoveEvent, MouseUpEvent, Orientation,
        ParentElement, Pixels, Point, Role, StatefulInteractiveElement, Styled, Window,
        accesskit::ActionData, canvas, div, prelude::FluentBuilder, px, relative,
    },
    json,
};

use crate::common::{axis, inert, kept};

/// How far an arrow key moves a handle.
const STEP: f32 = 10.;

/// What a group keeps from frame to frame. The panels are known by their nodes, so that one that
/// comes or goes in the middle leaves the others what they have.
#[derive(Clone, Default)]
struct Split(Rc<RefCell<State>>);

#[derive(Default)]
struct State {
    /// How long each panel is to be, and one that is closed was.
    sizes: HashMap<Node, f32>,
    /// How long each came out in the last frame.
    measured: HashMap<Node, f32>,
    /// The panels that were in the last frame, in order.
    shown: Vec<Node>,
    /// How long all of it is.
    whole: f32,
    held: Option<Held>,
}

/// The handle the pointer has hold of.
#[derive(Clone)]
struct Held {
    handle: Node,
    /// How many panels are before it, but for the one beside it.
    at: usize,
    from: Point<Pixels>,
    /// How far it was last moved. On macOS GPUI tells of a pointer that is held still over and
    /// over.
    by: f32,
    /// As they were when it was pressed. Each move counts from there, so that on the way back the
    /// panels are again what they were.
    panels: Vec<Panel>,
}

#[derive(Clone)]
struct Panel {
    node: Node,
    size: f32,
    least: f32,
    most: f32,
    fixed: bool,
}

/// How long the panels are with a handle moved by so much, which is no further than they let it.
///
/// As gpui-base has it, the panel the handle goes away from takes what the others give: the one on
/// the other side until it is at its least, and then the one after that. One that is `fixed` gives
/// only to the handle beside it.
fn moved(panels: &[Panel], at: usize, by: f32) -> Vec<f32> {
    let mut sizes: Vec<_> = panels.iter().map(|panel| panel.size).collect();
    let (takes, gives): (_, Vec<_>) = if by > 0. {
        (at, (at + 1..panels.len()).collect())
    } else {
        (at + 1, (0..=at).rev().collect())
    };
    let mut left = by.abs().min(panels[takes].most - sizes[takes]).max(0.);

    for &give in &gives {
        if give == gives[0] || !panels[give].fixed {
            let part = (sizes[give] - panels[give].least).max(0.).min(left);

            sizes[give] -= part;
            sizes[takes] += part;
            left -= part;
        }
    }

    sizes
}

/// A size as the app writes it: a number of pixels, or a share of the whole, `"30%"`.
fn length(node: Node, prop: &str, cx: &App) -> Option<DefiniteLength> {
    match node.prop(prop, cx) {
        Json::Number(pixels) => Some(px(pixels.as_f64()? as f32).into()),
        Json::String(share) => {
            let share: f32 = share.strip_suffix('%')?.trim().parse().ok()?;

            Some(relative(share / 100.))
        }
        _ => None,
    }
}

fn least(node: Node, cx: &App) -> DefiniteLength {
    length(node, "minSize", cx).unwrap_or(PANEL_MIN_SIZE.into())
}

/// The panels in a group that are not closed.
fn shown(group: Node, cx: &App) -> Vec<Node> {
    group
        .children(cx)
        .into_iter()
        .filter(|child| {
            child.is("ui.resizable-panel", cx) && child.prop("open", cx) != Json::Bool(false)
        })
        .collect()
}

/// How many panels are before a handle, but for the one beside it. Nothing for one that is not
/// between two, for that beside it is closed, or that has another handle between it and the panel.
fn at(group: Node, handle: Node, shown: &[Node], cx: &App) -> Option<usize> {
    let (mut before, mut last) = (0, 0);

    for child in group.children(cx) {
        if shown.contains(&child) {
            before += 1;
        } else if child.is("ui.resizable-handle", cx) {
            let between = before > last && before < shown.len();

            if child == handle {
                return between.then(|| before - 1);
            }
            if between {
                last = before;
            }
        }
    }

    None
}

/// The group a part is right inside of.
fn group(node: Node, cx: &App) -> Option<Node> {
    node.parent(cx).filter(|group| group.is("ui.resizable", cx))
}

fn split(group: Node, cx: &mut App) -> Split {
    group.keep(cx, |_| Split::default())
}

impl Split {
    /// The panels of the last frame, and how far each can go.
    fn panels(&self, window: &Window, cx: &App) -> Vec<Panel> {
        let state = self.0.borrow();
        let pixels = |length: DefiniteLength| {
            f32::from(length.to_pixels(px(state.whole).into(), window.rem_size()))
        };

        state
            .shown
            .iter()
            .map(|&node| {
                let least = pixels(least(node, cx));

                Panel {
                    node,
                    size: state.measured.get(&node).copied().unwrap_or_default(),
                    least,
                    most: length(node, "maxSize", cx)
                        .map_or(f32::MAX, pixels)
                        .max(least),
                    fixed: node.flag("fixed", cx),
                }
            })
            .collect()
    }

    /// Calls each panel's handler for an event with what it has now, if that is not what it had.
    fn tell(&self, event: &'static str, had: &[Panel], cx: &mut App) {
        for panel in had {
            let (size, whole) = {
                let state = self.0.borrow();

                (state.measured.get(&panel.node).copied(), state.whole)
            };

            if let Some(size) = size
                && size != panel.size
            {
                // 32 bits have a third of 100 as 33.33333206176758.
                let rounded = |number: f32| (f64::from(number) * 100.).round() / 100.;
                let share = format!("{}%", rounded(size / whole * 100.));

                panel
                    .node
                    .send(event, json!({ "size": rounded(size), "share": share }), cx);
            }
        }
    }

    /// Has the panels be as long as this, and tells those that were not.
    fn go(&self, sizes: &[f32], window: &mut Window, cx: &mut App) {
        let had = self.panels(window, cx);

        {
            let state = &mut *self.0.borrow_mut();

            for (panel, &size) in had.iter().zip(sizes) {
                state.sizes.insert(panel.node, size);
                // It is what they will come out as, and there may be another move before that.
                state.measured.insert(panel.node, size);
            }
        }

        window.refresh();
        self.tell("resize", &had, cx);
    }

    /// Moves a handle by so much, for a key or a screen reader.
    fn step(&self, at: usize, by: f32, window: &mut Window, cx: &mut App) {
        let had = self.panels(window, cx);

        if at + 1 < had.len() {
            self.go(&moved(&had, at, by), window, cx);
            self.tell("release", &had, cx);
        }
    }

    fn drag(&self, axis: Axis, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
        let Some(mut held) = self.0.borrow().held.clone() else {
            return;
        };
        // To a whole pixel, for a line that is as sharp as it was.
        let by = f32::from((to - held.from).along(axis)).round();

        if by != held.by {
            let sizes = moved(&held.panels, held.at, by);

            held.by = by;
            self.0.borrow_mut().held = Some(held);
            self.go(&sizes, window, cx);
        }
    }

    /// Whether there was a handle, and it had been moved.
    fn let_go(&self, cx: &mut App) -> bool {
        let held = self.0.borrow_mut().held.take();

        if let Some(held) = &held {
            self.tell("release", &held.panels, cx);
            held.handle.send("drag", json!({ "dragging": false }), cx);
        }

        held.is_some_and(|held| held.by != 0.)
    }

    /// Keeps what a frame came out as. Whether that is not what the handles in it went by.
    fn measure(&self, shown: Vec<Node>, whole: Pixels) -> bool {
        let state = &mut *self.0.borrow_mut();
        let had = std::mem::replace(&mut state.whole, whole.into());

        // What has no room itself says nothing of how its panels are.
        if state.whole <= 0. {
            return false;
        }
        if state.shown == shown {
            return state.whole != had;
        }

        // One has come or gone, and the others made room for it or took what it had.
        state.sizes.extend(&state.measured);
        state.measured.retain(|panel, _| shown.contains(panel));
        state.shown = shown;
        true
    }
}

/// The panels are what a flex box makes of them, so that they are right in the first frame, and in
/// one where the window has another size.
pub fn resizable(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let axis = axis(node, Axis::Horizontal, cx);
    let split = split(node, cx);
    let shown = shown(node, cx);
    let copied = node.copied(cx);
    let held = split.0.borrow().held.clone();

    // It is no longer the handle it was: a panel came or went, or it is off, or gone.
    if let Some(held) = held
        && (held.handle.flag("disabled", cx)
            || at(node, held.handle, &shown, cx) != Some(held.at)
            || !(held.panels.iter().map(|panel| panel.node)).eq(shown.iter().copied()))
    {
        split.let_go(cx);
    }

    let children = node.children(cx);

    (split.0.borrow_mut().sizes).retain(|panel, _| children.contains(panel));

    let inside = div()
        .flex()
        .when(axis == Axis::Vertical, Styled::flex_col)
        .flex_auto()
        .min_h_0()
        .children(node.contents(window, cx))
        // After the panels, which have been measured by then.
        .when(!copied, |inside| inside.child(follow(split, shown, axis)));
    let resizable = div()
        .id(node.id())
        .size_full()
        .flex()
        .flex_col()
        .child(inside);

    node.view(resizable, window, cx)
}

fn cursor(axis: Axis) -> CursorStyle {
    match axis {
        Axis::Horizontal => CursorStyle::ResizeColumn,
        Axis::Vertical => CursorStyle::ResizeRow,
    }
}

/// Hears the pointer wherever it is in the window, or out of it, while it has hold of a handle.
fn follow(split: Split, shown: Vec<Node>, axis: Axis) -> impl IntoElement {
    let moves = split.clone();

    canvas(
        move |bounds, window, _| {
            // The handles say how long the panels are, which nobody knew until now.
            if split.measure(shown, bounds.size.along(axis)) && window.is_a11y_active() {
                window.request_animation_frame();
            }
        },
        move |_, (), window, _| {
            if moves.0.borrow().held.is_some() {
                window.set_window_cursor_style(cursor(axis));
            }

            let up = moves.clone();

            window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                if phase.capture() && event.dragging() {
                    moves.drag(axis, event.position, window, cx);
                } else if phase.capture() {
                    // Let go while the panels were not drawn, to hear of it.
                    moves.let_go(cx);
                }
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                if phase.capture() && event.button == MouseButton::Left && up.let_go(cx) {
                    // It was dragged, which is no click on it.
                    cx.stop_propagation();
                }
            });
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

pub fn panel(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(group) = group(node, cx) else {
        return div().into_any_element();
    };
    let shown = shown(group, cx);

    if !shown.contains(&node) {
        return div().into_any_element();
    }

    let split = split(group, cx);
    let axis = axis(group, Axis::Horizontal, cx);
    let fixed = node.flag("fixed", cx);
    let panel = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_auto()
        .min_h_0()
        .overflow_hidden()
        .children(node.contents(window, cx));
    // Around it, for no style to change how long it is.
    let around = div().flex().flex_col();
    let around = {
        let state = split.0.borrow();
        let known = |panel: &Node| state.shown.contains(panel);
        let given = |panel: Node| {
            let had = state.sizes.get(&panel).map(|&size| px(size).into());

            had.or_else(|| length(panel, "defaultSize", cx))
        };

        // Among those that are there, each keeps its part of the whole.
        let (basis, grow, shrink) = if known(&node) {
            let size = state.sizes.get(&node).copied().unwrap_or_default();

            // The one that has come is to have what it asks for, so these give a thousand times
            // as much. They are no less than one, which for CSS is all of what there is to give.
            (px(size).into(), size.max(1.), 1000.)
        } else if let Some(size) = given(node) {
            // It takes more only if nobody else is there to.
            let last = shown
                .iter()
                .all(|&panel| panel.flag("fixed", cx) || !known(&panel) && given(panel).is_some());

            (size, if last { 1. } else { 0. }, 1.)
        } else if shown.iter().any(known) {
            (relative(1. / shown.len() as f32), 0., 1.)
        } else {
            (px(0.).into(), 1., 1.)
        };

        around
            .flex_basis(basis)
            .flex_grow(if fixed { 0. } else { grow })
            .flex_shrink(if fixed { 0. } else { shrink })
    };
    let (least, most) = (least(node, cx), length(node, "maxSize", cx));
    let around = match axis {
        Axis::Horizontal => around
            .min_w(least)
            .when_some(most, |around, most| around.max_w(most)),
        Axis::Vertical => around
            .min_h(least)
            .when_some(most, |around, most| around.max_h(most)),
    };

    around
        .child(node.view(panel, window, cx))
        .when(!node.copied(cx), |around| {
            around.on_prepaint(move |bounds, _, _| {
                let size = bounds.size.along(axis).into();

                split.0.borrow_mut().measured.insert(node, size);
            })
        })
        .into_any_element()
}

pub fn handle(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some((group, at)) =
        group(node, cx).and_then(|group| Some((group, at(group, node, &shown(group, cx), cx)?)))
    else {
        return div().into_any_element();
    };
    let split = split(group, cx);
    let axis = axis(group, Axis::Horizontal, cx);
    let focus = node.focus(None, window, cx);
    let copied = node.copied(cx);
    let disabled = node.flag("disabled", cx);
    let whole = split.0.borrow().whole;
    let panels = split.panels(window, cx);
    // Of the panel before it, in whole percents: as it is, and as far as the handle can go.
    let share = |by: f32| {
        let size = moved(&panels, at, by)[at];

        f64::from((size / whole * 100.).round())
    };
    let step = |by: f32| {
        let split = split.clone();

        move |_: Option<&ActionData>, window: &mut Window, cx: &mut App| {
            split.step(at, by, window, cx);
        }
    };
    let handle = inert(div().id(node.id()).flex().flex_col().flex_auto(), disabled)
        .when(!disabled || focus.is_focused(window), |handle| {
            handle.track_focus(&focus)
        })
        .role(Role::Splitter)
        // Which way the line goes, and not the panels.
        .aria_orientation(match axis {
            Axis::Horizontal => Orientation::Vertical,
            Axis::Vertical => Orientation::Horizontal,
        })
        .when(at + 1 < panels.len() && whole > 0., |handle| {
            handle
                .aria_numeric_value(share(0.))
                .aria_min_numeric_value(share(f32::NEG_INFINITY))
                .aria_max_numeric_value(share(f32::INFINITY))
        })
        .when(!disabled && !copied, |handle| {
            let (pressed, set) = (split.clone(), split.clone());

            handle
                .cursor(cursor(axis))
                .on_a11y_action(AccessibleAction::Increment, step(STEP))
                .on_a11y_action(AccessibleAction::Decrement, step(-STEP))
                .on_a11y_action(AccessibleAction::SetValue, move |data, window, cx| {
                    if let Some(ActionData::NumericValue(value)) = data {
                        let now = (set.panels(window, cx).get(at)).map_or(0., |panel| panel.size);

                        set.step(at, *value as f32 / 100. * whole - now, window, cx);
                    }
                })
                .on_mouse_down(MouseButton::Left, move |event, window, cx| {
                    // Not for a press on a button in it.
                    if window.default_prevented() || node.pressed_inside(cx) {
                        return;
                    }

                    // What it is in would be dragged, or move the window by it. The keyboard stays
                    // where it is too, as with gpui-base's: with the text that is being written.
                    cx.stop_propagation();

                    let panels = pressed.panels(window, cx);

                    if at + 1 < panels.len() {
                        pressed.0.borrow_mut().held = Some(Held {
                            handle: node,
                            at,
                            from: event.position,
                            by: 0.,
                            panels,
                        });
                        node.send("drag", json!({ "dragging": true }), cx);
                    }
                })
        })
        .children(node.contents(window, cx));

    // Not on the handle, whose `onKeyDown` would not hear of a key that is taken here.
    div()
        .flex()
        .flex_col()
        .flex_none()
        .when(!disabled && !copied, |around| {
            around.on_key_down(move |event, window, cx| {
                let key = &event.keystroke;
                let by = match (axis, key.key.as_str()) {
                    (Axis::Horizontal, "left") | (Axis::Vertical, "up") => -STEP,
                    (Axis::Horizontal, "right") | (Axis::Vertical, "down") => STEP,
                    (_, "home") => f32::NEG_INFINITY,
                    (_, "end") => f32::INFINITY,
                    _ => return,
                };

                // The key is for what has the keyboard, which may be a field in the handle.
                if !key.modifiers.modified() && focus.is_focused(window) {
                    split.step(at, by, window, cx);
                    cx.stop_propagation();
                }
            })
        })
        .child(node.view(kept(handle), window, cx))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use react_gpui::harness::{Harness, WINDOW, spoken};

    use super::*;
    use crate::{
        common::tests::{node, told, window},
        slider::tests::{BLUE, GREEN, RED, down, drag, up},
    };

    const PANELS: [&str; 3] = ["#ff0000", "#00ff00", "#0000ff"];

    /// Panels with these props in 300 by 200, red, green and blue, and a black handle of 10 between
    /// each two. The panels are 11, 12 and 13, and the handles 21 and 22.
    fn nodes(group: &Json, panels: &[Json]) -> Vec<Vec<Json>> {
        let down = group["orientation"] == "vertical";
        let mut nodes = vec![node(2, "ui.resizable", WINDOW, group)];

        for ((panel, color), id) in panels.iter().zip(PANELS).zip(11..) {
            if id > 11 {
                let side = if down { "height" } else { "width" };
                let handle = json!({
                    "aria-label": "Between",
                    "events": ["drag", "focus", "keyDown"],
                    "style": [{ "d": { "size": { side: "10px" }, "background": "#000000" } }],
                });

                nodes.push(node(id + 9, "ui.resizable-handle", 2, &handle));
            }

            nodes.push(node(
                id,
                "ui.resizable-panel",
                2,
                &with(
                    panel,
                    &json!({ "style": [{ "d": { "background": color } }] }),
                ),
            ));
        }

        nodes
    }

    fn with(props: &Json, more: &Json) -> Json {
        let mut props = props.as_object().unwrap().clone();

        props.extend(more.as_object().unwrap().clone());
        props.into()
    }

    /// How long each panel is along the window, by its colour.
    fn lengths(window: &mut Harness, y: f32) -> [usize; 3] {
        // Every fifth pixel: a picture is taken for each.
        let colors: Vec<_> = (0..60)
            .map(|x| window.color(x as f32 * 5. + 2., y))
            .collect();

        [RED, GREEN, BLUE].map(|color| colors.iter().filter(|&&other| other == color).count() * 5)
    }

    fn events(props: Json) -> Json {
        with(&props, &json!({ "events": ["resize", "release"] }))
    }

    #[test]
    fn panels_have_what_they_ask_for_and_the_others_the_rest() {
        let sizes = [
            json!({ "defaultSize": 50, "minSize": 0 }),
            json!({}),
            json!({ "defaultSize": "20%", "minSize": 0 }),
        ];
        let mut one = window(nodes(&json!({}), &sizes));

        assert_eq!(lengths(&mut one, 100.), [50, 170, 60]);
        // They go down the window, and all of them are given more than there is.
        let half = json!({ "defaultSize": "50%", "minSize": 0 });
        let mut two = window(nodes(
            &json!({ "orientation": "vertical" }),
            &[half.clone(), half],
        ));

        assert_eq!(
            [90., 100., 110.].map(|y| two.color(150., y)),
            [RED, Some([0, 0, 0]), GREEN]
        );
    }

    #[test]
    fn a_handle_pushes_on_to_the_next_panel_and_all_is_as_it_was_on_the_way_back() {
        let sizes = [
            events(json!({ "defaultSize": 100, "minSize": 50 })),
            events(json!({ "minSize": 50, "maxSize": 150 })),
            events(json!({ "defaultSize": 80, "minSize": 40 })),
        ];
        let mut window = window(nodes(&json!({}), &sizes));

        assert_eq!(lengths(&mut window, 100.), [100, 100, 80]);
        down(&mut window, 105., 50.);
        assert_eq!(told(&mut window), [r#"drag 21 {"dragging":true}"#]);
        // Out of the panels, and out of the window.
        drag(&mut window, 175., 500.);
        assert_eq!(lengths(&mut window, 100.), [170, 50, 60]);
        assert_eq!(
            told(&mut window),
            [
                r#"resize 11 {"size":170,"share":"56.67%"}"#,
                r#"resize 12 {"size":50,"share":"16.67%"}"#,
                r#"resize 13 {"size":60,"share":"20%"}"#,
            ]
        );
        drag(&mut window, 900., 500.);
        assert_eq!(lengths(&mut window, 100.), [190, 50, 40]);
        drag(&mut window, 125., 500.);
        assert_eq!(lengths(&mut window, 100.), [120, 80, 80]);
        told(&mut window);
        // Held still, which macOS tells of over and over.
        drag(&mut window, 125., 500.);
        up(&mut window, 125., 500.);
        assert_eq!(
            told(&mut window),
            [
                r#"release 11 {"size":120,"share":"40%"}"#,
                r#"release 12 {"size":80,"share":"26.67%"}"#,
                r#"drag 21 {"dragging":false}"#,
            ]
        );
        drag(&mut window, 200., 100.);
        assert_eq!(told(&mut window), [""; 0]);
        // The one it goes away from takes no more than it can have.
        down(&mut window, 125., 50.);
        drag(&mut window, 10., 50.);
        up(&mut window, 10., 50.);
        assert_eq!(lengths(&mut window, 100.), [50, 150, 80]);
    }

    #[test]
    fn a_fixed_panel_stays_as_it_is_when_the_window_grows_and_when_it_is_pushed_on() {
        let sizes = [
            json!({ "defaultSize": 50, "minSize": 0, "fixed": true }),
            json!({ "defaultSize": 40, "minSize": 0 }),
            json!({ "minSize": 0 }),
        ];
        let mut around = nodes(&json!({}), &sizes);
        let wide = |width: &str| json!({ "style": [{ "d": { "size": { "width": width, "height": "100%" } } }] });

        around.insert(0, node(8, "view", WINDOW, &wide("150px")));
        around[1][2][1] = 8.into();

        let mut window = window(around);

        assert_eq!(lengths(&mut window, 100.), [50, 40, 40]);
        window.commit(json!([["props", 8, wide("230px")]]));
        assert_eq!(lengths(&mut window, 100.), [50, 80, 80]);
        window.commit(json!([["props", 8, wide("150px")]]));
        assert_eq!(lengths(&mut window, 100.), [50, 40, 40]);
        // By the handle that is not beside it, and by the one that is.
        down(&mut window, 105., 50.);
        drag(&mut window, 0., 50.);
        up(&mut window, 0., 50.);
        assert_eq!(lengths(&mut window, 100.), [50, 0, 80]);
        down(&mut window, 55., 50.);
        drag(&mut window, 35., 50.);
        up(&mut window, 35., 50.);
        assert_eq!(lengths(&mut window, 100.), [30, 20, 80]);
    }

    #[test]
    fn one_that_comes_or_goes_in_the_middle_leaves_the_others_what_they_have() {
        let least = json!({ "minSize": 0 });
        let mut window = window(nodes(&json!({}), &[least.clone(), least.clone()]));

        down(&mut window, 150., 50.);
        drag(&mut window, 95., 50.);
        up(&mut window, 95., 50.);
        assert_eq!(lengths(&mut window, 100.), [90, 200, 0]);

        let props = |more: Json| {
            with(
                &with(&least, &more),
                &json!({ "style": [{ "d": { "background": "#0000ff" } }] }),
            )
        };
        let handle = json!({ "style": [{ "d": { "size": { "width": "10px" } } }] });

        window.commit(json!([
            ["create", 13, "ui.resizable-panel"],
            ["props", 13, props(json!({ "defaultSize": 50 }))],
            ["insert", 2, 13, 12],
            ["create", 22, "ui.resizable-handle"],
            ["props", 22, handle],
            ["insert", 2, 22, 12],
        ]));
        // The two give in the same proportion as they have.
        assert_eq!(lengths(&mut window, 100.), [70, 160, 50]);
        assert_eq!(window.color(100., 100.), BLUE);
        // It is closed, and there again with what it had.
        window.commit(json!([["props", 13, props(json!({ "open": false }))]]));
        assert_eq!(lengths(&mut window, 100.), [90, 200, 0]);
        window.commit(json!([["props", 13, props(json!({ "open": true }))]]));
        assert_eq!(lengths(&mut window, 100.), [70, 160, 50]);
        // While a handle is held too, which is let go by it.
        down(&mut window, 75., 50.);
        window.commit(json!([["remove", 2, 13], ["remove", 2, 22]]));
        assert_eq!(
            told(&mut window).last().unwrap(),
            r#"drag 21 {"dragging":false}"#
        );
        drag(&mut window, 10., 50.);
        assert_eq!(lengths(&mut window, 100.), [90, 200, 0]);
    }

    #[test]
    fn the_keyboard_moves_a_handle_and_a_press_does_not_take_it() {
        let sizes = [
            events(json!({ "defaultSize": 100, "minSize": "20%", "maxSize": 150 })),
            events(json!({ "minSize": 0 })),
        ];
        let mut nodes = nodes(&json!({ "events": ["keyDown"] }), &sizes);

        nodes.push(node(
            9,
            "ui.button",
            12,
            &json!({ "events": ["blur"], "style": [] }),
        ));

        let mut window = window(nodes);

        window.call("focus", json!({ "id": 9, "focus": true }));
        told(&mut window);
        window.press(105., 50., MouseButton::Left);
        assert_eq!(
            told(&mut window),
            [
                r#"drag 21 {"dragging":true}"#,
                r#"drag 21 {"dragging":false}"#,
            ]
        );
        window.call("focus", json!({ "id": 21, "focus": true }));
        told(&mut window);
        window.key("right");
        assert_eq!(
            told(&mut window),
            [
                // The app hears of the key all the same.
                "keyDown 21",
                r#"resize 11 {"size":110,"share":"36.67%"}"#,
                r#"resize 12 {"size":180,"share":"60%"}"#,
                r#"release 11 {"size":110,"share":"36.67%"}"#,
                r#"release 12 {"size":180,"share":"60%"}"#,
            ]
        );
        assert_eq!(lengths(&mut window, 199.), [110, 180, 0]);
        window.key("home");
        assert_eq!(lengths(&mut window, 199.), [60, 230, 0]);
        window.key("end");
        assert_eq!(lengths(&mut window, 199.), [150, 140, 0]);
        window.key("left");
        assert_eq!(lengths(&mut window, 199.), [140, 150, 0]);
        told(&mut window);
        // These are for what is around it.
        for key in ["up", "down", "shift-left", "a"] {
            window.key(key);
            assert_eq!(told(&mut window), ["keyDown 21", "keyDown 2"], "{key}");
        }
    }

    #[test]
    fn a_drag_is_no_click_and_a_button_in_a_handle_has_its_own_press_and_keys() {
        let clicks = json!({
            "events": ["click"],
            "style": [{ "d": { "size": { "width": "10px", "height": "50px" } } }],
        });
        let mut nodes = nodes(&json!({}), &[json!({ "defaultSize": 100 }), json!({})]);

        nodes.push(node(31, "ui.button", 21, &clicks));

        let mut window = window(nodes);

        down(&mut window, 105., 25.);
        drag(&mut window, 125., 25.);
        up(&mut window, 105., 25.);
        assert_eq!(told(&mut window), ["click 31"]);
        assert_eq!(lengths(&mut window, 100.), [100, 190, 0]);
        window.call("focus", json!({ "id": 31, "focus": true }));
        window.key("right");
        assert_eq!(lengths(&mut window, 100.), [100, 190, 0]);
        told(&mut window);

        window.commit(json!([["props", 21, {
            "events": ["click"],
            "style": [{ "d": { "size": { "width": "10px" }, "background": "#000000" } }],
        }]]));
        down(&mut window, 105., 100.);
        drag(&mut window, 125., 100.);
        up(&mut window, 125., 100.);
        assert_eq!(told(&mut window), [""; 0]);
        window.press(125., 100., MouseButton::Left);
        assert_eq!(told(&mut window), ["click 21"]);
    }

    #[test]
    fn a_handle_is_drawn_again_for_a_screen_reader_until_it_says_what_there_is() {
        let split = Split::default();

        for (whole, again) in [(300., true), (300., false), (200., true), (200., false)] {
            assert_eq!(split.measure(Vec::new(), px(whole)), again, "{whole}");
        }

        // One with no room is not waited for.
        assert!(!split.measure(Vec::new(), px(0.)));
    }

    #[test]
    fn a_handle_that_is_off_moves_nothing() {
        let sizes = [events(json!({ "defaultSize": 100 })), events(json!({}))];
        let mut window = window(nodes(&json!({}), &sizes));
        let props = |off: bool| {
            json!([["props", 21, {
                "disabled": off,
                "events": ["drag", "focus"],
                "style": [{ "d": { "size": { "width": "10px" }, "background": "#000000" } }],
            }]])
        };

        // While it is held too.
        down(&mut window, 105., 50.);
        window.commit(props(true));
        drag(&mut window, 150., 50.);
        window.commit(props(false));
        drag(&mut window, 150., 50.);
        assert_eq!(lengths(&mut window, 100.), [100, 190, 0]);
        up(&mut window, 150., 50.);
        told(&mut window);
        window.commit(props(true));
        down(&mut window, 105., 50.);
        drag(&mut window, 150., 50.);
        up(&mut window, 150., 50.);
        window.key("tab");
        window.key("right");
        assert_eq!(told(&mut window), [""; 0]);
        assert_eq!(lengths(&mut window, 100.), [100, 190, 0]);
    }

    #[test]
    fn a_handle_is_a_splitter_to_a_screen_reader() {
        let sizes = [
            json!({ "defaultSize": "25%", "minSize": "10%", "maxSize": "50%" }),
            json!({}),
        ];
        let read = spoken(
            &[crate::module],
            nodes(&json!({}), &sizes).concat().into(),
            21,
        );
        let focus = read["gpui_focus"].as_str().unwrap();
        let aria = &read["nodes"][focus]["aria"];

        assert_eq!(aria["role"], "Splitter", "{aria}");
        assert_eq!(aria["label"], "Between", "{aria}");
        assert_eq!(aria["orientation"], "Vertical", "{aria}");
        assert_eq!(aria["numeric_value"], 25., "{aria}");
        assert_eq!(aria["min_numeric_value"], 10., "{aria}");
        assert_eq!(aria["max_numeric_value"], 50., "{aria}");
    }
}
