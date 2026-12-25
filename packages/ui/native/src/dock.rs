//! A dock: panels in tabs and splits. What is where is JavaScript's, and so is what each move does
//! to it. Here is what only Rust can keep up with, where a tab that is dragged would go and how far
//! a handle has been pulled, and the panels are drawn where their group is, wherever React has them.
//!
//! None of it is gpui-base's `DockArea`, which has a view and an entity for each panel, keeps the
//! layout to itself, and draws a handle that has no style, no events and no keyboard. Its drop
//! zones and its least size are followed here.

use std::{
    cell::{Cell, RefCell},
    mem,
    rc::Rc,
};

use gpui_base::{ElementExt, PANEL_MIN_SIZE, Placement, Tab, Tabs, dock::DropPlaceholderBounds};
use react_gpui::{
    Json, Node,
    gpui::{
        AccessibleAction, Along, AnyElement, App, Axis, Bounds, CursorStyle, InteractiveElement,
        IntoElement, MouseButton, MouseMoveEvent, MouseUpEvent, Orientation, ParentElement, Pixels,
        Point, StatefulInteractiveElement, Styled, Window, canvas, div, point,
        prelude::FluentBuilder, px, size,
    },
    json,
};

use crate::common::{self, Focused, along, around, axis, place, taken};

const DOCK: &str = "ui.dock";
const LIST: &str = "ui.dock-tab-list";
const TAB: &str = "ui.dock-tab";
const SPLIT: &str = "ui.dock-split";

/// What a dock keeps from frame to frame.
#[derive(Default)]
struct Dock {
    /// Where each tab, each list of them and each content was drawn.
    places: RefCell<Vec<(Node, Bounds<Pixels>)>>,
    /// Where what is dragged would go.
    target: RefCell<Option<Target>>,
}

#[derive(Clone)]
struct Target {
    /// What it is over: a list of tabs, or a content.
    on: Node,
    /// The part of that it would take. Between two tabs it has no width.
    part: Bounds<Pixels>,
    /// The `DockPlace` that JavaScript is told.
    to: Json,
}

fn kept(node: Node, cx: &mut App) -> Option<Rc<Dock>> {
    let dock = if node.is(DOCK, cx) {
        node
    } else {
        around(node, DOCK, cx)?
    };

    Some(dock.keep(cx, |_| Rc::default()))
}

impl Dock {
    fn put(&self, node: Node, bounds: Bounds<Pixels>) {
        self.places.borrow_mut().push((node, bounds));
    }

    /// Where a panel would go that is let go here, if that is anywhere but where it is.
    fn target(&self, dragged: &Json, at: Point<Pixels>, cx: &App) -> Option<Target> {
        let places = self.places.borrow();
        let &(on, bounds) = places
            .iter()
            .find(|(node, bounds)| !node.is(TAB, cx) && bounds.contains(&at))?;
        let panels = on.prop("panels", cx);
        let panels = panels.as_array()?;
        let own = panels.iter().position(|panel| panel == dragged);
        let other = panels.iter().find(|&panel| panel != dragged);

        if on.is(LIST, cx) {
            let tabs: Vec<_> = places
                .iter()
                .filter(|(tab, _)| tab.is(TAB, cx) && around(*tab, LIST, cx) == Some(on))
                .map(|(_, bounds)| bounds)
                .collect();
            let index = tabs.iter().filter(|tab| tab.center().x < at.x).count();
            let left = match tabs.get(index) {
                Some(tab) => tab.left(),
                None => tabs.last()?.right(),
            };

            return own
                .is_none_or(|own| index != own && index != own + 1)
                .then(|| Target {
                    on,
                    part: Bounds::new(point(left, bounds.top()), size(px(0.), bounds.size.height)),
                    to: json!({ "panel": other, "index": index }),
                });
        }

        // The middle of a dock with nothing in it.
        if panels.is_empty() {
            return Some(Target {
                on,
                part: bounds,
                to: json!({}),
            });
        }

        let side = edge(bounds, at);
        // A panel does not go beside itself.
        let other = other.filter(|_| side.is_some() || own.is_none())?;
        let part = DropPlaceholderBounds::for_placement(bounds, side);
        let mut to = json!({ "panel": other });

        if let Some(side) = side {
            to["side"] = json!(match side {
                Placement::Top => "top",
                Placement::Right => "right",
                Placement::Bottom => "bottom",
                Placement::Left => "left",
            });
        }

        Some(Target {
            on,
            part: Bounds::new(bounds.origin + part.origin(), part.size()),
            to,
        })
    }
}

/// The edge a place is near, as gpui-base has it: a third of the way in, and its sides first.
fn edge(bounds: Bounds<Pixels>, at: Point<Pixels>) -> Option<Placement> {
    let x = (at.x - bounds.left()) / bounds.size.width;
    let y = (at.y - bounds.top()) / bounds.size.height;

    if x < 0.35 {
        Some(Placement::Left)
    } else if x > 0.65 {
        Some(Placement::Right)
    } else if y < 0.35 {
        Some(Placement::Top)
    } else if y > 0.65 {
        Some(Placement::Bottom)
    } else {
        None
    }
}

/// The panels in it are drawn by the contents that show them.
pub fn dock(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let dragged = node.prop("dragging", cx);
    let drags = !dragged.is_null() && !node.copied(cx);
    let kept = node.keep(cx, |_| Rc::<Dock>::default());

    if !node.copied(cx) {
        kept.places.borrow_mut().clear();
    }

    // It was let go where nobody heard of it, or called off.
    if drags && !cx.has_active_drag() {
        kept.target.take();
        node.send("release", Json::Null, cx);
    }

    let contents: Vec<_> = node
        .children(cx)
        .into_iter()
        .filter(|child| child.prop("panel", cx).is_null())
        .collect();
    let contents: Vec<_> = contents
        .into_iter()
        .filter_map(|child| child.draw(window, cx))
        .collect();
    let dock = div()
        .id(node.id())
        .flex()
        .flex_col()
        .children(contents)
        .when(drags, |dock| {
            dock.on_key_down(|event, window, cx| {
                if event.keystroke.key == "escape" && cx.stop_active_drag(window) {
                    cx.stop_propagation();
                }
            })
            .child(follow(node, dragged, kept))
        });

    node.view(dock, window, cx)
}

/// Hears where the pointer is, while a tab is dragged.
fn follow(node: Node, dragged: Json, kept: Rc<Dock>) -> impl IntoElement {
    canvas(
        |_, _, _| (),
        move |_, (), window, _| {
            let moved = (dragged.clone(), kept.clone());

            // GPUI draws a frame for each move of a drag.
            window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                if phase.capture() {
                    let (dragged, kept) = &moved;

                    kept.target
                        .replace(kept.target(dragged, event.position, cx));
                }
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                if phase.capture() && event.button == MouseButton::Left && cx.has_active_drag() {
                    let to = kept.target(&dragged, event.position, cx);

                    kept.target.take();
                    node.send("release", json!({ "to": to.map(|target| target.to) }), cx);
                }
            });
        },
    )
    .absolute()
    .size_0()
}

/// Moves the keyboard between the tabs in it.
pub fn list(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let kept = kept(node, cx).filter(|_| !node.copied(cx));
    let list = Tabs::new(node.id())
        .children(node.contents(window, cx))
        .when_some(kept, |list, kept| {
            list.on_prepaint(move |mut bounds, window, _| {
                // One that scrolls has this moved along with the tabs, and shows no more than this.
                let shows = window.content_mask().bounds;

                if shows.size.width <= bounds.size.width {
                    bounds.origin.x = shows.origin.x;
                    bounds.size.width = shows.size.width;
                }

                kept.put(node, bounds);
            })
        });

    node.view(along(list, Axis::Horizontal), window, cx)
}

pub fn tab(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let kept = kept(node, cx).filter(|_| !node.copied(cx));
    let focus = node.focus(None, window, cx);
    let pressed = focus.clone();
    let closing = focus.clone();
    let closable = node.flag("closable", cx) && !node.flag("disabled", cx);
    let element = Tab::new(node.id())
        .selected(node.flag("selected", cx))
        .disabled(node.flag("disabled", cx))
        // Only a screen reader is told, and to count them takes a while.
        .when(window.is_a11y_active(), |tab| {
            let (at, of) = place(node, TAB, LIST, cx);

            tab.set_position(at, of)
        })
        .on_click(move |event, window, cx| {
            // What closes it does not show it first.
            if !taken(node, event, &pressed, window, cx) {
                node.send("change", Json::Null, cx);
            }
        })
        .children(node.contents(window, cx))
        .when_some(kept, |tab, kept| {
            tab.on_prepaint(move |bounds, _, _| kept.put(node, bounds))
        })
        .when(closable, |tab| {
            tab.on_key_down(move |event, window, cx| {
                let key = &event.keystroke;

                // Not one that a field in it has no use for.
                if matches!(key.key.as_str(), "delete" | "backspace")
                    && !key.modifiers.modified()
                    && closing.is_focused(window)
                {
                    node.send("close", Json::Null, cx);
                    cx.stop_propagation();
                }
            })
        });
    let element = common::kept(element);
    let id = node.id();

    node.view(Focused { element, id, focus }, window, cx)
}

/// Shows the one of the dock's panels that is selected in its group.
pub fn content(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let shown = node.prop("shown", cx);
    let panel = around(node, DOCK, cx)
        .filter(|_| !shown.is_null())
        .and_then(|dock| {
            dock.children(cx)
                .into_iter()
                .find(|child| child.prop("panel", cx) == shown)
        });
    let kept = kept(node, cx).filter(|_| !node.copied(cx));
    let content = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_1()
        .min_h_0()
        .overflow_hidden()
        .children(panel.and_then(|panel| panel.draw(window, cx)))
        .children(node.contents(window, cx))
        .when_some(kept, |content, kept| {
            content.on_prepaint(move |bounds, _, _| kept.put(node, bounds))
        });

    node.view(content, window, cx)
}

/// Is where a drop would go, and nowhere while that is not in what it is in.
pub fn indicator(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let target = kept(node, cx).and_then(|kept| kept.target.borrow().clone());
    let on = target.filter(|target| {
        let mut around = node.parent(cx);

        while around.is_some_and(|around| around != target.on) {
            around = around.and_then(|around| around.parent(cx));
        }

        around.is_some() && !node.copied(cx)
    });
    let Some(Target { part, .. }) = on else {
        return div().absolute().into_any_element();
    };
    let contents = node.contents(window, cx);
    let shown = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_none()
        .size_full()
        .children(contents);
    let shown = div()
        .flex()
        .justify_center()
        .w(part.size.width)
        .h(part.size.height)
        .child(node.view(shown, window, cx));

    // By its place in the window: the tabs may have been scrolled.
    canvas(
        move |_, window, cx| {
            let mut shown = shown.into_any_element();

            shown.prepaint_as_root(part.origin, part.size.into(), window, cx);
            shown
        },
        |_, mut shown, window, cx| shown.paint(window, cx),
    )
    .absolute()
    .size_0()
    .into_any_element()
}

/// What a split keeps from frame to frame.
#[derive(Default)]
struct Split {
    /// How long each of its panes was drawn.
    long: RefCell<Vec<Pixels>>,
    held: Cell<Option<Held>>,
}

impl Split {
    /// How long the panes before and after a handle were last drawn.
    fn beside(&self, at: usize) -> [Pixels; 2] {
        let long = self.long.borrow();

        [at.checked_sub(1), Some(at)]
            .map(|at| at.and_then(|at| long.get(at).copied()).unwrap_or_default())
    }
}

/// What the pointer has hold of.
#[derive(Clone, Copy)]
struct Held {
    /// The handle, whose place can change while it is held.
    by: Node,
    from: Pixels,
    /// How long the panes before and after it were then.
    long: [Pixels; 2],
    /// The `size` each would have by now.
    now: Option<[f32; 2]>,
}

/// The parts of a split that have a size, and not the handles between them.
fn panes(split: Node, cx: &App) -> Vec<Node> {
    split
        .children(cx)
        .into_iter()
        .filter(|child| child.prop("size", cx).is_number())
        .collect()
}

/// The place among the panes of the one after a handle, unless the handle is gone.
fn place_of(handle: Node, cx: &App) -> Option<usize> {
    handle.prop("at", cx).as_u64().map(|at| at as usize)
}

fn size_of(pane: Node, cx: &App) -> f32 {
    pane.prop("size", cx).as_f64().unwrap_or_default() as f32
}

/// The `size` the two panes at a handle have once it has gone this far.
///
/// ponytail: only those two give and take, down to gpui-base's least size, which is also that of
/// one with a split in it. Have it ask what is inside if that is ever felt.
fn pulled(split: Node, at: usize, long: [Pixels; 2], by: Pixels, cx: &App) -> Option<[f32; 2]> {
    let panes = panes(split, cx);
    let pair = [*panes.get(at.checked_sub(1)?)?, *panes.get(at)?];
    let [before, after] = pair.map(|pane| size_of(pane, cx));
    let whole = long[0] + long[1];
    let least = PANEL_MIN_SIZE.min(whole / 2.);
    let first = (long[0] + by).clamp(least, whole - least);

    Some(match pair.map(|pane| pane.flag("fixed", cx)) {
        [true, _] => [first.as_f32(), after],
        [_, true] => [before, (whole - first).as_f32()],
        _ => {
            let first = (before + after) * (first / whole);

            [first, before + after - first]
        }
    })
}

/// As JavaScript is told of them, without what the sums leave of a 0.95.
fn sized(sizes: [f32; 2]) -> Json {
    json!({ "sizes": sizes.map(|size| (f64::from(size) * 1e4).round() / 1e4) })
}

/// Panes beside each other, some as long as they say and the others sharing what is left.
pub fn split(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let axis = axis(node, Axis::Horizontal, cx);
    let kept = node.keep(cx, |_| Rc::<Split>::default());
    let held = kept
        .held
        .get()
        .and_then(|held| Some((place_of(held.by, cx)?, held.now?)));
    let panes = panes(node, cx);
    // What is not `fixed` is divided by this: shares of less than 1 in all would leave room.
    let whole: f32 = panes
        .iter()
        .filter(|pane| !pane.flag("fixed", cx))
        .map(|&pane| size_of(pane, cx))
        .sum();

    if !node.copied(cx) {
        kept.long.borrow_mut().resize(panes.len(), px(0.));
    }

    let children: Vec<_> = node
        .children(cx)
        .into_iter()
        .filter_map(|child| {
            let Some(at) = panes.iter().position(|&pane| pane == child) else {
                return child.draw(window, cx);
            };
            let own = held.and_then(|(after, now)| now.get((at + 1).checked_sub(after)?).copied());
            let size = own.unwrap_or_else(|| size_of(child, cx));
            let kept = kept.clone();
            let pane = div()
                .flex()
                .flex_col()
                .overflow_hidden()
                .map(|pane| match axis {
                    Axis::Horizontal => pane.min_w(PANEL_MIN_SIZE),
                    Axis::Vertical => pane.min_h(PANEL_MIN_SIZE),
                })
                .map(|pane| {
                    if child.flag("fixed", cx) {
                        pane.flex_grow(0.).flex_shrink(1.).flex_basis(px(size))
                    } else {
                        pane.flex_grow(size / whole)
                            .flex_shrink(1.)
                            .flex_basis(px(0.))
                    }
                })
                .children(child.contents(window, cx))
                .when(!node.copied(cx), |pane| {
                    pane.on_prepaint(move |bounds, window, _| {
                        let now = bounds.size.along(axis);

                        if let Some(long) = kept.long.borrow_mut().get_mut(at)
                            && mem::replace(long, now) != now
                            && window.is_a11y_active()
                        {
                            // The handles have said how long the panes were before.
                            window.on_next_frame(|window, _| window.refresh());
                        }
                    })
                });

            Some(pane.into_any_element())
        })
        .collect();
    let split = div()
        .id(node.id())
        .flex()
        .when(axis == Axis::Vertical, Styled::flex_col)
        .flex_1()
        .min_h_0()
        .min_w_0()
        .overflow_hidden()
        .children(children);

    node.view(split, window, cx)
}

/// How far a key pulls a handle.
fn stride(key: &str, axis: Axis) -> Option<Pixels> {
    Some(match (key, axis) {
        ("left", Axis::Horizontal) | ("up", Axis::Vertical) => px(-10.),
        ("right", Axis::Horizontal) | ("down", Axis::Vertical) => px(10.),
        ("home", _) => -Pixels::MAX,
        ("end", _) => Pixels::MAX,
        _ => return None,
    })
}

pub fn handle(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(split) = around(node, SPLIT, cx) else {
        return div().into_any_element();
    };
    let focus = node.focus(None, window, cx);
    let axis = axis(split, Axis::Horizontal, cx);
    let at = place_of(node, cx).unwrap_or_default();
    let kept = split.keep(cx, |_| Rc::<Split>::default());
    let disabled = node.flag("disabled", cx) || node.copied(cx);
    let (cursor, line) = match axis {
        Axis::Horizontal => (CursorStyle::ResizeLeftRight, Orientation::Vertical),
        Axis::Vertical => (CursorStyle::ResizeUpDown, Orientation::Horizontal),
    };
    let long = kept.beside(at);
    let drawn = kept.clone();
    // By how long they are once it is called: this frame is not laid out yet.
    let pull = move |by: Pixels, cx: &mut App| {
        if let Some(sizes) = pulled(split, at, drawn.beside(at), by, cx) {
            node.send("change", sized(sizes), cx);
        }
    };

    if node.flag("disabled", cx) && kept.held.get().is_some_and(|held| held.by == node) {
        kept.held.take();
    }

    let element = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_none()
        .cursor(cursor)
        .track_focus(&focus)
        .aria_orientation(line)
        .aria_min_numeric_value(0.)
        .aria_max_numeric_value(100.)
        .aria_numeric_value(f64::from(
            (long[0] / (long[0] + long[1]).max(px(1.)) * 100.).round(),
        ))
        .children(node.contents(window, cx))
        .when(!disabled, |handle| {
            let held = kept.clone();
            let [more, less] = [pull.clone(), pull.clone()];

            handle
                .on_a11y_action(AccessibleAction::Increment, move |_, _, cx| {
                    more(px(10.), cx)
                })
                .on_a11y_action(AccessibleAction::Decrement, move |_, _, cx| {
                    less(px(-10.), cx)
                })
                .on_mouse_down(MouseButton::Left, move |event, window, cx| {
                    // What has the keyboard keeps it, and what the dock is in is not moved by it.
                    window.prevent_default();
                    cx.stop_propagation();
                    held.held.set(Some(Held {
                        by: node,
                        from: event.position.along(axis),
                        long: held.beside(at),
                        now: None,
                    }));
                    node.send("hold", json!({ "held": true }), cx);
                })
                .on_key_down(move |event, _, cx| {
                    let key = &event.keystroke;

                    if let Some(by) = stride(&key.key, axis)
                        && !key.modifiers.modified()
                    {
                        pull(by, cx);
                        cx.stop_propagation();
                    }
                })
                .child(drag(node, split, at, axis, cursor, kept))
        });

    node.view(common::kept(element), window, cx)
}

/// Hears the pointer wherever it is in the window, or out of it, while it has hold of a handle.
fn drag(
    node: Node,
    split: Node,
    at: usize,
    axis: Axis,
    cursor: CursorStyle,
    kept: Rc<Split>,
) -> impl IntoElement {
    let held = move |kept: &Split| kept.held.get().filter(|held| held.by == node);
    let let_go = move |kept: &Split, cx: &mut App| {
        if let Some(Held { now, .. }) = held(kept) {
            kept.held.take();

            if let Some(sizes) = now {
                node.send("change", sized(sizes), cx);
            }

            node.send("hold", json!({ "held": false }), cx);
        }
    };

    canvas(
        |_, _, _| (),
        move |_, (), window, _| {
            if held(&kept).is_some() {
                window.set_window_cursor_style(cursor);
            }

            let moved = kept.clone();

            window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                if !phase.capture() {
                    return;
                }

                if !event.dragging() {
                    // Let go while it was not drawn, to hear of it.
                    let_go(&moved, cx);
                } else if let Some(held) = held(&moved) {
                    let by = event.position.along(axis) - held.from;
                    let now = pulled(split, at, held.long, by, cx);

                    moved.held.set(Some(Held { now, ..held }));
                    window.refresh();
                }
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                if phase.capture() && event.button == MouseButton::Left {
                    let_go(&kept, cx);
                }
            });
        },
    )
    .absolute()
    .size_0()
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        gpui::{Keystroke, Modifiers, MouseDownEvent},
        harness::{Harness, WINDOW, at, spoken},
    };

    use super::*;
    use crate::common::tests::{node, told};

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);
    const YELLOW: Option<[u8; 3]> = Some([255, 255, 0]);

    fn styled(style: Json) -> Json {
        json!([{ "d": style }])
    }

    fn tab_of(id: u32, panel: &str, group: u32, selected: bool) -> Vec<Json> {
        let props = json!({
            "aria-label": panel,
            "closable": true,
            "drag": true,
            "dragType": "dock-panel",
            "events": ["change", "click", "close", "dragStart", "focus"],
            "role": "Tab",
            "selected": selected,
            "style": styled(json!({
                "background": "#808080",
                "size": { "width": "40px", "height": "20px" },
            })),
        });

        node(id, TAB, group, &props)
    }

    fn content_of(id: u32, pane: u32, panels: &Json, shown: &str) -> Vec<Json> {
        node(
            id,
            "ui.dock-content",
            pane,
            &json!({ "panels": panels, "shown": shown }),
        )
    }

    fn indicator_in(id: u32, parent: u32) -> Vec<Json> {
        let style = json!({ "background": "#ffff00", "size": { "width": "6px" } });
        let style = if parent == 23 || parent == 33 {
            json!({ "background": "#ffff00" })
        } else {
            style
        };

        node(
            id,
            "ui.dock-drop-indicator",
            parent,
            &json!({ "style": styled(style) }),
        )
    }

    /// A dock of 404 by 200 with a red and a green panel in the left half, `a` of them shown, and
    /// a blue one in the right. The tabs are 40 by 20, and what is between the halves 4 wide.
    fn nodes() -> Vec<Vec<Json>> {
        let panel = |id: u32, panel: &str, color: &str| {
            let style = json!({ "background": color, "flex_grow": 1 });

            node(
                id,
                "view",
                2,
                &json!({
                    "aria-label": panel,
                    "panel": panel,
                    "role": "TabPanel",
                    "style": styled(style),
                }),
            )
        };
        let dock = json!({
            "events": ["release"],
            "style": styled(json!({ "size": { "width": "404px", "height": "200px" } })),
        });
        let handle = json!({
            "aria-label": "Resize",
            "at": 1,
            "events": ["change", "focus", "hold"],
            "role": "Splitter",
            "style": styled(json!({ "background": "#808080", "flex_basis": "4px" })),
        });
        let (left, right) = (json!(["a", "b"]), json!(["c"]));

        vec![
            node(2, DOCK, WINDOW, &dock),
            panel(3, "a", "#ff0000"),
            panel(4, "b", "#00ff00"),
            panel(5, "c", "#0000ff"),
            node(10, SPLIT, 2, &json!({ "orientation": "horizontal" })),
            node(11, "view", 10, &json!({ "size": 1 })),
            node(12, "ui.dock-handle", 10, &handle),
            node(13, "view", 10, &json!({ "size": 1 })),
            node(20, LIST, 11, &json!({ "panels": left })),
            tab_of(21, "a", 20, true),
            tab_of(22, "b", 20, false),
            indicator_in(24, 20),
            content_of(23, 11, &left, "a"),
            indicator_in(25, 23),
            node(30, LIST, 13, &json!({ "panels": right })),
            tab_of(31, "c", 30, true),
            indicator_in(34, 30),
            content_of(33, 13, &right, "c"),
            indicator_in(35, 33),
        ]
    }

    /// With what React answers to the start of a drag and to its end.
    fn window() -> Harness {
        let mut window = Harness::with(500., 300., &[crate::module]);
        let nodes = nodes();

        window.activate();
        window.run(&format!(
            "globalThis.__dispatch = (kind, payload) => {{
                 if (kind !== 'event') return;
                 for (const event of [JSON.parse(payload)].flat()) {{
                     heard.push(event);
                     const dragging = {{ 21: 'a', 22: 'b', 31: 'c' }}[event.id];
                     if (event.type === 'dragStart' || event.type === 'release') {{
                         __host('commit', JSON.stringify([['props', 2, {{ ...{}, dragging }}]]));
                     }}
                 }}
             }}; ''",
            nodes[0][1][2]
        ));
        window.commit(Json::Array(nodes.concat()));
        window.draw();
        window
    }

    fn down(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseDownEvent {
            button: MouseButton::Left,
            position: at(x, y),
            modifiers: Modifiers::default(),
            click_count: 1,
            first_mouse: false,
        });
    }

    fn drag(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseMoveEvent {
            position: at(x, y),
            pressed_button: Some(MouseButton::Left),
            modifiers: Modifiers::default(),
        });
        window.draw();
    }

    fn up(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseUpEvent {
            button: MouseButton::Left,
            position: at(x, y),
            modifiers: Modifiers::default(),
            click_count: 1,
        });
        window.draw();
    }

    /// Takes hold of a tab and pulls it there, without letting go.
    fn pull(window: &mut Harness, tab: (f32, f32), to: (f32, f32)) {
        window.hover(tab.0, tab.1);
        down(window, tab.0, tab.1);
        drag(window, tab.0 + 5., tab.1 + 5.);
        drag(window, to.0, to.1);
    }

    const A: (f32, f32) = (20., 10.);
    const B: (f32, f32) = (60., 10.);
    const C: (f32, f32) = (224., 10.);

    fn released(window: &mut Harness) -> Vec<String> {
        told(window)
            .into_iter()
            .filter(|event| event.starts_with("release"))
            .collect()
    }

    #[test]
    fn a_group_draws_the_panel_it_shows_and_no_other() {
        let mut window = window();

        assert_eq!(
            [10., 190., 210., 390.].map(|x| window.color(x, 100.)),
            [RED, RED, BLUE, BLUE]
        );
        // All of the room is shared, however little each says it takes.
        window.commit(json!([
            ["props", 11, { "size": 0.1 }],
            ["props", 13, { "size": 0.1 }],
        ]));
        assert_eq!([190., 390.].map(|x| window.color(x, 100.)), [RED, BLUE]);
        window.commit(json!([
            ["props", 23, { "panels": ["c"], "shown": "c" }],
            ["props", 33, { "panels": ["a", "b"], "shown": "b" }],
        ]));
        assert_eq!([10., 210.].map(|x| window.color(x, 100.)), [BLUE, GREEN]);
    }

    #[test]
    fn a_tab_that_is_dragged_goes_where_it_is_let_go() {
        for (tab, to, place) in [
            // Among its own, where nothing comes of it beside where it is, and among others.
            (A, (55., 10.), json!(null)),
            (A, (70., 10.), json!({ "panel": "b", "index": 2 })),
            (A, (190., 10.), json!({ "panel": "b", "index": 2 })),
            (B, (10., 10.), json!({ "panel": "a", "index": 0 })),
            (A, (210., 10.), json!({ "panel": "c", "index": 0 })),
            (A, (300., 10.), json!({ "panel": "c", "index": 1 })),
            // The middle of a group, and its edges.
            (A, (304., 110.), json!({ "panel": "c" })),
            (A, (214., 110.), json!({ "panel": "c", "side": "left" })),
            (A, (394., 110.), json!({ "panel": "c", "side": "right" })),
            (A, (304., 30.), json!({ "panel": "c", "side": "top" })),
            (A, (304., 190.), json!({ "panel": "c", "side": "bottom" })),
            // Its own group, which it can leave but not join.
            (A, (100., 110.), json!(null)),
            (A, (100., 190.), json!({ "panel": "b", "side": "bottom" })),
            // One alone in its group cannot leave that for itself.
            (C, (304., 190.), json!(null)),
            (C, (300., 10.), json!(null)),
            // On nothing, and outside the dock.
            (A, (202., 100.), json!(null)),
            (A, (450., 250.), json!(null)),
        ] {
            let mut window = window();

            pull(&mut window, tab, to);
            assert_eq!(released(&mut window), [""; 0]);
            up(&mut window, to.0, to.1);
            assert_eq!(
                released(&mut window),
                [format!("release 2 {}", json!({ "to": place }))],
                "{tab:?} {to:?}"
            );
        }
    }

    #[test]
    fn a_tab_can_be_dropped_on_a_middle_with_nothing_in_it() {
        let mut window = window();

        window.commit(json!([["props", 33, { "panels": [] }]]));
        pull(&mut window, A, (390., 190.));
        // All of it, near an edge too.
        assert_eq!(window.color(210., 30.), YELLOW);
        up(&mut window, 390., 190.);
        assert_eq!(released(&mut window), [r#"release 2 {"to":{}}"#]);
    }

    #[test]
    fn where_it_would_go_shows_while_it_is_dragged() {
        let mut window = window();
        let below =
            |window: &mut Harness| [(304., 90.), (304., 130.)].map(|(x, y)| window.color(x, y));

        // The ghost is under the pointer, so none of these are.
        pull(&mut window, A, (304., 190.));
        assert_eq!(below(&mut window), [BLUE, YELLOW]);
        drag(&mut window, 304., 30.);
        assert_eq!(below(&mut window), [YELLOW, BLUE]);
        drag(&mut window, 330., 110.);
        assert_eq!(
            [(210., 30.), (390., 190.)].map(|(x, y)| window.color(x, y)),
            [YELLOW, YELLOW]
        );
        // Between two tabs, in the middle of where it would be.
        drag(&mut window, 300., 15.);
        assert_eq!(below(&mut window), [BLUE, BLUE]);
        assert_eq!(
            [239., 242., 246., 249.].map(|x| window.color(x, 5.)),
            [Some([128; 3]), YELLOW, YELLOW, Some([255; 3])]
        );
        up(&mut window, 300., 15.);
        assert_eq!(window.color(246., 5.), Some([255; 3]));
    }

    #[test]
    fn escape_calls_a_drag_off() {
        let mut window = window();

        pull(&mut window, A, (304., 110.));
        window.key("escape");
        window.draw();
        assert_eq!(released(&mut window), ["release 2"]);
        assert_eq!(window.color(210., 110.), BLUE);
        up(&mut window, 304., 110.);
        assert_eq!(released(&mut window), [""; 0]);
    }

    #[test]
    fn a_tab_that_cannot_be_closed_leaves_the_key_and_a_press_on_what_closes_it_shows_nothing() {
        let mut window = window();

        window.commit(Json::Array(
            [
                node(
                    26,
                    "ui.button",
                    22,
                    &json!({
                        "events": ["click"],
                        "style": styled(json!({ "size": { "width": "10px", "height": "10px" } })),
                    }),
                ),
                vec![json!(["props", 10, {
                    "events": ["keyDown"],
                    "orientation": "horizontal",
                }])],
            ]
            .concat(),
        ));
        window.press(60., 10., MouseButton::Left);
        assert_eq!(told(&mut window), ["click 26", "click 22"]);
        window.press(45., 10., MouseButton::Left);
        assert_eq!(told(&mut window), ["focus 22", "click 22", "change 22"]);
        window.key("delete");
        window.key("backspace");
        assert_eq!(told(&mut window), ["close 22", "close 22"]);
        window.commit(json!([["props", 22, { "events": ["close"] }]]));
        window.key("delete");
        assert_eq!(told(&mut window).len(), 1);
    }

    #[test]
    fn a_handle_sizes_what_is_beside_it_and_tells_once_it_is_let_go() {
        let mut window = window();

        down(&mut window, 202., 100.);
        drag(&mut window, 252., 100.);
        // There, and not told yet.
        assert_eq!([245., 260.].map(|x| window.color(x, 100.)), [RED, BLUE]);
        assert_eq!(told(&mut window), [r#"hold 12 {"held":true}"#]);
        up(&mut window, 252., 100.);
        assert_eq!(
            told(&mut window),
            [
                r#"change 12 {"sizes":[1.25,0.75]}"#,
                r#"hold 12 {"held":false}"#
            ]
        );
        // The app did not store it.
        assert_eq!(window.color(245., 100.), BLUE);

        // No further than what is there needs, and one that says its pixels is told in them.
        window.commit(json!([["props", 11, { "fixed": true, "size": 150 }]]));
        window.draw();
        assert_eq!([145., 160.].map(|x| window.color(x, 100.)), [RED, BLUE]);
        down(&mut window, 152., 100.);
        drag(&mut window, 2., 100.);
        up(&mut window, 2., 100.);
        assert_eq!(told(&mut window)[1], r#"change 12 {"sizes":[100,1]}"#);

        // One that is pressed and not moved changes nothing.
        window.press(152., 100., MouseButton::Left);
        assert_eq!(told(&mut window).len(), 2);
    }

    #[test]
    fn the_keyboard_comes_to_a_handle_and_moves_it() {
        let mut window = window();

        for next in ["focus 21", "focus 12", "focus 31"] {
            window.key("tab");
            assert_eq!(told(&mut window), [next]);
        }

        window.key("shift-tab");
        told(&mut window);

        for (key, sizes) in [
            ("right", "[1.05,0.95]"),
            ("left", "[0.95,1.05]"),
            ("home", "[0.5,1.5]"),
            ("end", "[1.5,0.5]"),
        ] {
            window.key(key);
            assert_eq!(
                told(&mut window),
                [format!(r#"change 12 {{"sizes":{sizes}}}"#)]
            );
        }

        // Those that go the other way are for what is around it.
        window.key("up");
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn each_key_goes_on_from_where_the_last_one_left_a_handle() {
        let mut window = window();

        window.call("focus", json!({ "id": 12, "focus": true }));

        // As when a key is held: no frame but the one that shows what the last did.
        for sizes in [[1.05, 0.95], [1.1, 0.9], [1.15, 0.85]] {
            told(&mut window);
            window.update(|window, cx| {
                window.dispatch_keystroke(Keystroke::parse("right").unwrap(), cx)
            });
            assert_eq!(
                told(&mut window),
                [format!("change 12 {}", json!({ "sizes": sizes }))]
            );
            window.commit(json!([
                ["props", 11, { "size": sizes[0] }],
                ["props", 13, { "size": sizes[1] }],
            ]));
        }
    }

    #[test]
    fn a_handle_is_still_held_when_a_pane_before_it_goes() {
        let mut window = window();
        let handle = |at: u32| {
            json!({
                "at": at,
                "events": ["change", "hold"],
                "style": styled(json!({ "background": "#808080", "flex_basis": "2px" })),
            })
        };

        // Three of a third each, the last of them empty.
        window.commit(Json::Array(
            [
                node(14, "ui.dock-handle", 10, &handle(2)),
                node(15, "view", 10, &json!({ "size": 1 })),
            ]
            .concat(),
        ));
        window.draw();
        down(&mut window, 270., 100.);
        drag(&mut window, 280., 100.);
        told(&mut window);
        window.commit(json!([
            ["remove", 10, 11],
            ["remove", 10, 12],
            ["props", 14, handle(1)]
        ]));
        drag(&mut window, 289., 100.);
        up(&mut window, 289., 100.);

        let told = told(&mut window);

        assert_eq!(told.len(), 2, "{told:?}");
        assert_eq!(told[1], r#"hold 14 {"held":false}"#);
        // And it is the app's again how long they are.
        window.commit(json!([["props", 15, { "size": 3 }]]));
        window.draw();
        assert_eq!(
            [90., 115.].map(|x| window.color(x, 100.)),
            [BLUE, Some([255; 3])]
        );
    }

    #[test]
    fn a_key_in_a_field_in_a_tab_does_not_close_it() {
        let mut window = window();

        window.commit(Json::Array(node(
            26,
            "ui.input",
            22,
            &json!({ "autoFocus": true, "events": ["focus"] }),
        )));
        window.draw();
        assert_eq!(told(&mut window), ["focus 26"]);
        window.key("backspace");
        window.key("delete");
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn a_screen_reader_hears_tabs_panels_and_handles() {
        let of = |id: u32| {
            let read = spoken(&[crate::module], nodes().concat().into(), id);
            let focus = read["gpui_focus"].as_str().unwrap().to_owned();
            let aria = read["nodes"][&focus]["aria"].clone();

            (read, aria)
        };
        let (read, tab) = of(22);

        assert_eq!(tab["role"], "Tab", "{tab}");
        assert_eq!(tab["label"], "b", "{tab}");
        assert_eq!(tab["position_in_set"], 1, "{tab}");

        let roles: Vec<_> = read["nodes"]
            .as_object()
            .unwrap()
            .values()
            .map(|node| (&node["aria"]["role"], &node["aria"]["label"]))
            .collect();
        let has = |role: &str, label: &str| {
            roles
                .iter()
                .any(|&(own, called)| own == role && called == label)
        };

        assert!(roles.iter().any(|(role, _)| *role == "TabList"), "{read}");
        // Those that show, and not the one that does not.
        assert!(has("TabPanel", "a") && has("TabPanel", "c"), "{read}");
        assert!(!has("TabPanel", "b"), "{read}");

        let (_, handle) = of(12);

        assert_eq!(handle["role"], "Splitter", "{handle}");
        assert_eq!(handle["orientation"], "Vertical", "{handle}");
        assert_eq!(handle["numeric_value"], 50., "{handle}");
    }
}
