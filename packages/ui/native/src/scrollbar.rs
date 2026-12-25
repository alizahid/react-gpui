//! A scrollbar for a view or a list of core's, which keeps where it is itself. It shows, is
//! dragged and goes where it is pressed as gpui-base's does, which paints its thumb itself and
//! so has nothing for an app to style.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::Duration,
};

use gpui_base::ElementExt;
use react_gpui::{
    Node, Scrolled,
    gpui::{
        Along, AnyElement, App, Axis, Bounds, HitboxBehavior, InteractiveElement, IntoElement,
        MouseButton, MouseExitEvent, MouseMoveEvent, MouseUpEvent, ParentElement, Pixels, Point,
        Styled, Task, Window, canvas, div, prelude::FluentBuilder, px, relative,
    },
    json,
};

use crate::common::{along, around, axis, kept};

/// How long it shows after the last that was done with it, and the least a thumb is long.
const IDLE: Duration = Duration::from_secs(2);
const SHORTEST: Pixels = px(48.);

/// What a scrollbar keeps from frame to frame.
#[derive(Clone, Default)]
struct Bar(Rc<Kept>);

#[derive(Default)]
struct Kept {
    /// Where what it scrolls was in the last frame.
    at: Cell<Option<Pixels>>,
    /// Hides it once nothing has been done with it for a while.
    idle: RefCell<Option<Task<()>>>,
    over: Cell<bool>,
    /// How far into the thumb the pointer has hold of it.
    held: Cell<Option<Pixels>>,
    /// Where the thumb can go, and where it is.
    track: Cell<Bounds<Pixels>>,
    thumb: Cell<Bounds<Pixels>>,
    /// What JavaScript was last told: whether it shows, and whether it is dragged.
    told: Cell<(bool, bool)>,
}

impl Bar {
    fn of(node: Node, cx: &mut App) -> Self {
        node.keep(cx, |_| Self::default())
    }

    /// Something was done with it, so it shows for a while.
    fn stir(&self, window: &Window, cx: &App) {
        let bar = self.clone();

        *self.0.idle.borrow_mut() = Some(window.spawn(cx, async move |cx| {
            cx.background_executor().timer(IDLE).await;
            bar.0.idle.take();
            // The window may be gone by now.
            let _ = cx.update(|window, _| window.refresh());
        }));
    }

    /// Whether it shows, and tells JavaScript, which hides it by its style.
    fn shows(
        &self,
        node: Node,
        scrolled: Scrolled,
        axis: Axis,
        window: &Window,
        cx: &mut App,
    ) -> bool {
        let kept = &self.0;
        let (at, held) = (scrolled.at.along(axis), kept.held.get().is_some());
        let (mode, was) = (node.prop("mode", cx), kept.told.get());

        if kept.at.replace(Some(at)).is_some_and(|last| last != at) || kept.over.get() && was.0 {
            self.stir(window, cx);
        }

        let shows = scrolled.max.along(axis) > px(0.)
            && (mode == "always"
                || held
                || mode == "hover" && kept.over.get()
                || kept.idle.borrow().is_some());

        if kept.told.replace((shows, held)) != (shows, held) {
            node.send("state", json!({ "shown": shows, "dragging": held }), cx);
        }

        shows
    }

    /// The pointer has come over it, or gone.
    fn over(&self, over: bool, window: &mut Window, cx: &App) {
        if self.0.over.replace(over) != over {
            if self.0.told.get().0 {
                self.stir(window, cx);
            }

            window.refresh();
        }
    }

    /// Scrolls so that the thumb is where the pointer has it.
    fn drag(&self, target: Node, axis: Axis, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
        let (Some(held), Some(scrolled)) = (self.0.held.get(), target.scrolled(cx)) else {
            return;
        };
        let track = self.0.track.get();
        let room = track.size.along(axis) - self.0.thumb.get().size.along(axis);

        if room > px(0.) {
            let part = (to.along(axis) - held - track.origin.along(axis)) / room;
            let max = scrolled.max.along(axis);

            target.scroll(scrolled.at.apply_along(axis, |_| max * part), window, cx);
        }
    }

    fn let_go(&self, target: Node, window: &mut Window, cx: &mut App) {
        if self.0.held.take().is_some() {
            self.stir(window, cx);
            target.hold(false, window, cx);
            window.refresh();
        }
    }
}

/// What is scrolled by a scrollbar.
fn target(node: Node, cx: &App) -> Option<Node> {
    Node::find(&node.prop("target", cx), cx)
}

pub fn scrollbar(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let bar = Bar::of(node, cx);
    let axis = axis(node, Axis::Vertical, cx);
    let element = along(div(), axis)
        .id(node.id())
        .children(node.contents(window, cx));
    // The copy that follows a drag is not where the scrollbar is.
    let element = match target(node, cx).filter(|_| !node.copied(cx)) {
        Some(target) => {
            let scrolled = target.scrolled(cx);
            let shows = bar.shows(node, scrolled.unwrap_or_default(), axis, window, cx);
            let pressed = bar.clone();

            element
                .when(shows, |element| {
                    element.on_mouse_down(MouseButton::Left, move |event, window, cx| {
                        let (at, thumb) = (event.position, pressed.0.thumb.get());
                        // Beside the thumb, the middle of it goes there.
                        let held = if thumb.contains(&at) {
                            at.along(axis) - thumb.origin.along(axis)
                        } else {
                            thumb.size.along(axis) / 2.
                        };

                        // Nothing under it is pressed, and what has the keyboard keeps it.
                        cx.stop_propagation();
                        pressed.0.held.set(Some(held));
                        target.hold(true, window, cx);
                        pressed.drag(target, axis, at, window, cx);
                        window.refresh();
                    })
                })
                .child(follow(bar, target, scrolled, axis))
        }
        None => element,
    };

    node.view(kept(element), window, cx)
}

/// Hears the pointer wherever it is while it has hold of the thumb, and when it comes over the
/// scrollbar and goes. It has what it scrolls drawn once more if that was laid out after the
/// scrollbar and is not where it was.
fn follow(bar: Bar, target: Node, was: Option<Scrolled>, axis: Axis) -> impl IntoElement {
    canvas(
        |bounds, window, _| window.insert_hitbox(bounds, HitboxBehavior::Normal),
        move |_, hitbox, window, cx| {
            if target.scrolled(cx) != was {
                window.on_next_frame(|window, _| window.refresh());
            }

            window.on_mouse_event({
                let bar = bar.clone();

                move |event: &MouseMoveEvent, phase, window, cx| {
                    if !phase.capture() {
                        return;
                    }

                    bar.over(hitbox.is_hovered(window), window, cx);

                    if event.dragging() {
                        bar.drag(target, axis, event.position, window, cx);
                    } else {
                        // Let go while the scrollbar was not drawn, to hear of it.
                        bar.let_go(target, window, cx);
                    }
                }
            });
            window.on_mouse_event({
                let bar = bar.clone();

                // It is often at the edge of the window, which the pointer leaves with no move.
                move |_: &MouseExitEvent, _, window, cx| bar.over(false, window, cx)
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, window, cx| {
                if phase.capture() && event.button == MouseButton::Left {
                    bar.let_go(target, window, cx);
                }
            });
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

/// As long, against the track, as what shows is against all there is.
pub fn thumb(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let contents = node.contents(window, cx);
    let Some((bar, axis, scrolled)) = around(node, "ui.scrollbar", cx).and_then(|around| {
        let axis = axis(around, Axis::Vertical, cx);
        let scrolled = target(around, cx)?.scrolled(cx).unwrap_or_default();

        Some((Bar::of(around, cx), axis, scrolled))
    }) else {
        return div().into_any_element();
    };
    let [at, max, view] = [
        scrolled.at.along(axis),
        scrolled.max.along(axis),
        scrolled.view.along(axis),
    ];
    let long = relative(if max > px(0.) {
        view / (view + max)
    } else {
        1.
    });
    let part = if max > px(0.) { at / max } else { 0. };
    // What is left of the track is shared by what is before the thumb and what is after it.
    let space = |part| div().flex_basis(px(0.)).flex_grow(part);
    let thumb = div().id(node.id()).flex().flex_col().flex_none();
    let thumb = match axis {
        Axis::Horizontal => thumb.h_full().w(long).min_w(SHORTEST).max_w_full(),
        Axis::Vertical => thumb.w_full().h(long).min_h(SHORTEST).max_h_full(),
    };
    let track = bar.clone();

    along(div(), axis)
        .relative()
        .size_full()
        .child(space(part))
        .child(
            node.view(
                thumb
                    .children(contents)
                    .on_prepaint(move |bounds, _, _| bar.0.thumb.set(bounds)),
                window,
                cx,
            ),
        )
        .child(space(1. - part))
        .on_prepaint(move |bounds, _, _| track.0.track.set(bounds))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::{Modifiers, MouseDownEvent, ScrollDelta, ScrollEvent},
        harness::{Harness, WINDOW, at},
    };

    use super::*;
    use crate::common::tests::{node, told, window};

    const LIST: u32 = 2;
    const BAR: u32 = 3;
    const THUMB: u32 = 4;

    /// Something of this kind, 100 by 100 at the corner of the window, that has 200 to scroll
    /// through, half of it red and then half of it green. Beside it a scrollbar 20 wide on black,
    /// or below it, with a blue thumb that is so half as long as it.
    fn scene(kind: &str, orientation: &str, props: &Json) -> Harness {
        let across = orientation == "horizontal";
        let square = |color: &str| json!([{ "d": { "size": { "width": "100px", "height": "100px" }, "flex_shrink": 0., "background": color } }]);
        let list = json!({
            "count": 2,
            "estimatedItemHeight": 100,
            "overdraw": 100,
            "events": ["scroll"],
            "scrollbar": false,
            "style": [{ "d": {
                "size": { "width": "100px", "height": "100px" },
                "flex_direction": if across { "Row" } else { "Column" },
                "overflow": { "x": "Scroll", "y": "Scroll" },
            } }],
        });
        let (inset, size) = if across {
            (
                json!({ "left": "0px", "top": "100px" }),
                json!({ "width": "100px", "height": "20px" }),
            )
        } else {
            (
                json!({ "left": "100px", "top": "0px" }),
                json!({ "width": "20px", "height": "100px" }),
            )
        };
        let mut bar = json!({
            "events": ["state"],
            "mode": "always",
            "orientation": orientation,
            "target": LIST,
            "style": [{ "d": { "position": "Absolute", "inset": inset, "size": size, "background": "#000000" } }],
        });

        bar.as_object_mut()
            .unwrap()
            .extend(props.as_object().unwrap().clone());

        let mut nodes = vec![
            // Before what it scrolls, which is laid out after it.
            node(BAR, "ui.scrollbar", WINDOW, &bar),
            node(
                THUMB,
                "ui.scrollbar-thumb",
                BAR,
                &json!({ "style": [{ "d": { "background": "#0000ff" } }] }),
            ),
            node(LIST, kind, WINDOW, &list),
        ];

        for (index, color) in ["#ff0000", "#00ff00"].into_iter().enumerate() {
            let id = 10 + index as u32 * 2;
            let inside = json!({ "style": square(color), "index": index });

            if kind == "view" {
                nodes.push(node(id, "view", LIST, &inside));
            } else {
                nodes.push(node(id, "row", LIST, &json!({ "index": index })));
                nodes.push(node(id + 1, "view", id, &inside));
            }
        }

        let mut window = window(nodes);

        // Once what it scrolls has been laid out.
        window.draw();
        window.draw();
        window
    }

    fn pointer(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseMoveEvent {
            position: at(x, y),
            pressed_button: Some(MouseButton::Left),
            modifiers: Modifiers::default(),
        });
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

    fn up(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseUpEvent {
            button: MouseButton::Left,
            position: at(x, y),
            modifiers: Modifiers::default(),
            click_count: 1,
        });
    }

    /// Where JavaScript was told that the list is, one after another, and how the scrollbar is.
    fn heard(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .filter_map(|event| match event["type"].as_str()? {
                "scroll" => Some(format!("{} {}", event["x"], event["y"])),
                "state" => Some(event["sent"].to_string()),
                _ => None,
            })
            .collect()
    }

    const BLACK: Option<[u8; 3]> = Some([0, 0, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);
    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);

    #[test]
    fn dragging_the_thumb_scrolls_what_it_is_for() {
        for (kind, orientation) in [
            ("view", "vertical"),
            ("view", "horizontal"),
            ("list", "vertical"),
            ("uniform-list", "vertical"),
        ] {
            let mut window = scene(kind, orientation, &json!({}));
            let across = orientation == "horizontal";
            // Along it, and beside what it scrolls.
            let place = |along: f32| if across { (along, 110.) } else { (110., along) };
            let colors = |window: &mut Harness| {
                [20., 80.].map(|along| {
                    let (x, y) = place(along);

                    window.color(x, y)
                })
            };
            let told = |to: f32| {
                if across {
                    format!("{to} 0")
                } else {
                    format!("0 {to}")
                }
            };
            let drawn = window.color(1., 1.).is_some();

            if drawn {
                assert_eq!(colors(&mut window), [BLUE, BLACK], "{kind} {orientation}");
            }

            assert_eq!(heard(&mut window), [r#"{"shown":true,"dragging":false}"#]);

            let (x, y) = place(10.);

            down(&mut window, x, y);

            let (x, y) = place(35.);

            // Off it, across the way it goes.
            pointer(&mut window, x + 50., y + if across { 50. } else { 0. });

            // For a horizontal one 50 further along, which is past its end.
            let to = if across { 100. } else { 50. };

            assert_eq!(
                heard(&mut window),
                [r#"{"shown":true,"dragging":true}"#.to_owned(), told(to)],
                "{kind} {orientation}"
            );

            let (x, y) = place(200.);

            pointer(&mut window, x, y);
            up(&mut window, x, y);
            // It is let go, and goes with the pointer no more.
            pointer(&mut window, 0., 0.);
            window.draw();

            if drawn {
                assert_eq!(colors(&mut window), [BLACK, BLUE], "{kind} {orientation}");
                assert_eq!(window.color(50., 50.), GREEN, "{kind} {orientation}");
            }

            assert_eq!(
                heard(&mut window).last().unwrap(),
                r#"{"shown":true,"dragging":false}"#
            );
        }
    }

    #[test]
    fn a_press_beside_the_thumb_brings_its_middle_there_and_leaves_the_keyboard_be() {
        let mut window = scene("view", "vertical", &json!({}));

        window.commit(
            node(
                30,
                "ui.button",
                WINDOW,
                &json!({ "events": ["focus", "blur"] }),
            )
            .into(),
        );
        window.call("focus", json!({ "id": 30, "focus": true }));
        told(&mut window);
        down(&mut window, 110., 60.);
        up(&mut window, 110., 60.);

        let heard = told(&mut window);

        assert!(heard.iter().any(|event| event == "scroll 2"), "{heard:?}");
        assert!(heard.iter().all(|event| event != "blur 30"), "{heard:?}");

        if window.color(1., 1.).is_some() {
            assert_eq!(
                [30., 40., 80., 90.].map(|y| window.color(110., y)),
                [BLACK, BLUE, BLUE, BLACK]
            );
            // 35 of 50 down the track is 70 of 100.
            assert_eq!([25., 35.].map(|y| window.color(50., y)), [RED, GREEN]);
        }
    }

    #[test]
    fn it_shows_while_it_scrolls_and_for_a_while_after() {
        let wheel = |window: &mut Harness| {
            window.input(ScrollEvent {
                position: at(50., 50.),
                delta: ScrollDelta::Pixels(at(0., -10.)),
                ..ScrollEvent::default()
            });
        };
        let shown = |window: &mut Harness| {
            heard(window)
                .into_iter()
                .rfind(|event| event.starts_with('{'))
                .map(|event| event.contains(r#""shown":true"#))
        };
        let mut window = scene("list", "vertical", &json!({ "mode": "scrolling" }));

        assert_eq!(shown(&mut window), None);
        // One that does not show takes no press, and is not brought out by the pointer.
        down(&mut window, 110., 80.);
        up(&mut window, 110., 80.);
        window.hover(110., 80.);
        assert_eq!(heard(&mut window), [""; 0]);

        wheel(&mut window);
        assert_eq!(shown(&mut window), Some(true));
        window.wait(1500);
        assert_eq!(shown(&mut window), None);
        // The pointer on it has it stay.
        window.hover(110., 80.);
        window.wait(1500);
        window.wait(1500);
        assert_eq!(shown(&mut window), None);
        window.hover(50., 50.);
        window.wait(1500);
        assert_eq!(shown(&mut window), None);
        window.wait(1500);
        assert_eq!(shown(&mut window), Some(false));

        // By the pointer.
        let mut window = scene("list", "vertical", &json!({ "mode": "hover" }));

        window.hover(50., 50.);
        assert_eq!(shown(&mut window), None);
        window.hover(110., 80.);
        assert_eq!(shown(&mut window), Some(true));
    }

    #[test]
    fn the_pointer_leaves_it_when_it_leaves_the_window() {
        let mut window = scene("list", "vertical", &json!({ "mode": "hover" }));

        window.hover(110., 80.);
        window.input(MouseExitEvent {
            position: at(301., 80.),
            pressed_button: None,
            modifiers: Modifiers::default(),
        });
        window.wait(2500);
        assert_eq!(
            heard(&mut window),
            [
                r#"{"shown":true,"dragging":false}"#,
                r#"{"shown":false,"dragging":false}"#
            ]
        );
    }

    #[test]
    fn a_list_grows_after_a_scrollbar_that_went_in_the_middle_of_a_drag() {
        let mut window = scene("list", "vertical", &json!({}));

        down(&mut window, 110., 10.);
        pointer(&mut window, 110., 35.);
        window.commit(json!([["remove", WINDOW, BAR]]));
        up(&mut window, 110., 35.);
        window.commit(json!([["props", LIST, { "count": 20, "estimatedItemHeight": 100 }]]));
        heard(&mut window);
        window.call("rows", json!({ "id": LIST, "to": "by", "offset": 1000 }));

        let rows = window.heard();

        assert!(rows.iter().any(|event| event["start"] == 10), "{rows:?}");
    }

    #[test]
    fn it_draws_no_frames_for_what_does_not_scroll() {
        let mut window = window(vec![
            node(LIST, "view", WINDOW, &json!({})),
            node(BAR, "ui.scrollbar", WINDOW, &json!({ "target": LIST })),
        ]);
        let left = (0..5)
            .map(|_| {
                let asked = window.update(|window, cx| window.simulate_next_frame(cx));

                window.draw();
                asked
            })
            .last();

        assert_eq!(left, Some(0));
    }

    #[test]
    fn one_with_nothing_to_scroll_to_does_not_show() {
        let mut window = scene("view", "horizontal", &json!({ "orientation": "vertical" }));

        assert_eq!(heard(&mut window), [""; 0]);
        // What it scrolled has gone.
        window.commit(json!([["remove", WINDOW, LIST]]));
        window.draw();
        assert_eq!(heard(&mut window), [""; 0]);
    }
}
