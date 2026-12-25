//! Toasts, and the stack they are in. gpui-base puts them behind each other, and apart while the
//! pointer or the keyboard is in them. When one comes and goes is JavaScript's to say.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::Duration,
};

use gpui_base::{TOP_PRIORITY, ToastMotion, ToastStack, ToastStackState};
use react_gpui::{
    Node,
    gpui::{
        Anchor, AnyElement, App, Empty, FocusHandle, InteractiveElement, IntoElement, MouseButton,
        ParentElement, Role, StatefulInteractiveElement, Styled, WeakFocusHandle, Window,
        accesskit::Live, canvas, div, point, prelude::FluentBuilder, px,
    },
    json,
};

use crate::common::around;

/// How many times GPUI puts the stack off until later. What is put off most is laid out last and
/// has the pointer, and a popup in a dialog is put off twice.
/// ponytail: what is further in than this has the pointer in front of a toast. Go by the deepest
/// `Layer` that is open if anybody opens four dialogs from each other.
pub const TURNS: usize = 3;

/// What a stack keeps from frame to frame.
#[derive(Clone)]
struct Stack {
    state: Rc<RefCell<ToastStackState>>,
    focus: FocusHandle,
    /// What had the keyboard before a toast did.
    before: Rc<RefCell<Option<WeakFocusHandle>>>,
    /// Whether JavaScript has been told that no time is to go by.
    held: Rc<Cell<bool>>,
}

impl Stack {
    fn of(node: Node, cx: &mut App) -> Self {
        node.keep(cx, |cx| Self {
            state: Rc::default(),
            focus: cx.focus_handle(),
            before: Rc::default(),
            held: Rc::default(),
        })
    }

    fn hold(&self, node: Node, held: bool, cx: &mut App) {
        if self.held.replace(held) != held {
            node.send("hold", json!({ "held": held }), cx);
        }
    }
}

pub fn stack(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let stack = Stack::of(node, cx);
    let toasts: Vec<_> = (node.children(cx).into_iter())
        .filter_map(|toast| Some((toast.id(), toast.draw(window, cx)?)))
        .collect();

    if toasts.is_empty() {
        // It may have gone from under the pointer, and the next is not to open for that.
        stack.state.take();
        stack.hold(node, false, cx);
        return Empty.into_any_element();
    }

    if !stack.focus.contains_focused(window, cx) {
        *stack.before.borrow_mut() = window.focused(cx).map(|focus| focus.downgrade());
    }

    let number = |name: &str| node.prop(name, cx).as_f64();
    let gap = node.styled(div(), window, cx).style().gap.height;
    let motion = ToastMotion {
        duration: Duration::from_millis(number("duration").unwrap_or_default().max(0.) as u64),
        collapsed_peek: px(number("peek").unwrap_or_default() as f32),
        collapsed_visible: number("visible").unwrap_or_default().max(1.) as usize,
        expanded_gap: gap.map_or(px(0.), |gap| {
            gap.to_pixels(px(0.).into(), window.rem_size())
        }),
        ..ToastMotion::default()
    };
    let top = node.prop("side", cx) == "top";
    let align = node.prop("align", cx);
    let offset = px(number("offset").unwrap_or_default() as f32);
    let state = stack.state.borrow().clone();
    let toasts = toasts.into_iter().fold(
        ToastStack::new(node.id(), state.clone())
            .motion(motion)
            .placement(if top {
                Anchor::TopRight
            } else {
                Anchor::BottomRight
            })
            .focus_handle(stack.focus.clone()),
        |stack, (id, toast)| stack.item(id, toast),
    );
    let toasts = toasts
        .flex_none()
        .block_mouse_except_scroll()
        // Between two of them, where a press is to do nothing.
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default());
    let placed = div()
        .size_full()
        .p(offset)
        .flex()
        .flex_col()
        .when(!top, Styled::justify_end)
        .map(|placed| match align.as_str() {
            Some("start") => placed.items_start(),
            Some("center") => placed.items_center(),
            _ => placed.items_end(),
        })
        .child(node.view(toasts, window, cx));

    // The window's, wherever in it the stack is written, and over all else in it.
    canvas(
        move |_, window, cx| {
            let mut placed = placed.into_any_element();

            for _ in 0..TURNS {
                placed = node.defer(placed, TOP_PRIORITY, cx);
            }

            placed.prepaint_as_root(
                point(px(0.), px(0.)),
                window.viewport_size().into(),
                window,
                cx,
            );
            // Known only now that it has been laid out.
            stack.hold(node, state.is_expanded() || !window.is_window_active(), cx);
            placed
        },
        |_, mut placed, window, cx| {
            placed.paint(window, cx);
        },
    )
    .absolute()
    .size_0()
    .into_any_element()
}

pub fn toast(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let alert = node.flag("alert", cx);

    // On its way out with the keyboard in it, which goes back to where it was.
    if node.flag("exiting", cx)
        && focus.contains_focused(window, cx)
        && let Some(stack) = around(node, "ui.toast-stack", cx)
        && let Some(before) =
            (Stack::of(stack, cx).before.borrow().as_ref()).and_then(|it| it.upgrade())
    {
        window.defer(cx, move |window, cx| window.focus(&before, cx));
    }

    let toast = div()
        .id(node.id())
        .flex()
        .flex_col()
        .track_focus(&focus)
        .block_mouse_except_scroll()
        // A press on it does not take the keyboard from what is being typed in.
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .when(node.flag("closes", cx), |toast| {
            toast.on_key_down(move |event, _, cx| {
                if event.keystroke.key == "escape" && !event.keystroke.modifiers.modified() {
                    cx.stop_propagation();
                    node.send("close", json!({}), cx);
                }
            })
        })
        .role(if alert { Role::Alert } else { Role::Status })
        // What appears in it is read out, now or after what is being said. GPUI has no name for it.
        .a11y_synthetic_children(move |tree| {
            tree.parent_node()
                .set_live(if alert { Live::Assertive } else { Live::Polite });
        })
        .children(node.contents(window, cx));

    node.view(toast, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::{MouseButton, MouseExitEvent, point, px},
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use crate::common::tests::{node, sized, told, window};

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);

    fn toast(id: u32, colour: &str, more: &Json) -> Vec<Json> {
        let mut props = json!({
            "closes": true,
            "events": ["close"],
            "style": [{ "d": { "size": { "height": "40px" }, "background": colour } }],
        });

        (props.as_object_mut().unwrap()).extend(more.as_object().unwrap().clone());
        node(id, "ui.toast", 3, &props)
    }

    /// A blue toast in front of a red one, in a corner of a window of 300 by 200, and a field.
    fn stacked(more: &Json) -> Harness {
        let stack = json!({
            "duration": 100, "peek": 10, "visible": 3, "offset": 10, "align": "end",
            "side": "bottom", "events": ["hold", "mouseDown"],
            "style": [{ "d": {
                "size": { "width": "100px" }, "gap": { "width": "20px", "height": "20px" },
            } }],
        });
        let field = json!({ "autoFocus": true, "events": ["focus", "blur"],
            "style": [{ "d": sized("50px", "50px") }] });
        let mut window = window(vec![
            node(2, "ui.input", WINDOW, &field),
            node(3, "ui.toast-stack", WINDOW, &stack),
            toast(4, "#ff0000", more),
            toast(5, "#0000ff", more),
        ]);

        rest(&mut window);
        told(&mut window);
        window
    }

    /// Lets it come to rest, and says that it did: that no other frame is asked for.
    fn rest(window: &mut Harness) {
        for _ in 0..100 {
            window.wait(10);
            if window.update(|window, cx| window.simulate_next_frame(cx)) == 0 {
                return;
            }
        }

        panic!("it is still drawing");
    }

    #[test]
    fn toasts_are_behind_each_other_and_apart_while_the_pointer_is_in_them() {
        let mut window = stacked(&json!({}));

        // The one in front is from 150 to 190, and 10 of the other shows over it.
        assert_eq!(window.color(240., 170.), BLUE);
        assert_eq!(window.color(240., 145.), RED);
        assert_ne!(window.color(240., 135.), RED);
        // The one behind is narrower.
        assert_ne!(window.color(191.5, 145.), RED);

        window.hover(240., 170.);
        assert_eq!(told(&mut window), [r#"hold 3 {"held":true}"#]);
        rest(&mut window);
        assert_eq!(window.color(240., 170.), BLUE);
        assert_ne!(window.color(240., 140.), RED);
        assert_eq!(window.color(240., 110.), RED);
        assert_eq!(window.color(191.5, 110.), RED);

        // The pointer goes out of the window with no last move.
        window.input(MouseExitEvent {
            position: point(px(300.), px(170.)),
            ..Default::default()
        });
        assert_eq!(told(&mut window), [r#"hold 3 {"held":false}"#]);
        rest(&mut window);
        assert_eq!(window.color(240., 145.), RED);
    }

    #[test]
    fn a_press_on_a_toast_leaves_the_keyboard_and_reaches_nothing_under_it() {
        let mut window = stacked(&json!({ "events": ["mouseDown"] }));
        let under = json!({ "events": ["mouseDown"], "style": [{ "d": sized("300px", "200px") }] });
        let mut commit = node(6, "view", WINDOW, &under);

        // All of it is in a view as large as the window.
        commit.extend([json!(["append", 6, 2]), json!(["append", 6, 3])]);
        window.commit(commit.into());
        window.press(240., 170., MouseButton::Left);
        window.key("a");

        let heard = told(&mut window);

        assert!(heard[0].starts_with("mouseDown 5"), "{heard:?}");
        assert_eq!(heard.len(), 1, "{heard:?}");
        window.press(290., 5., MouseButton::Left);
        assert!(told(&mut window)[0].starts_with("mouseDown 6"));
    }

    #[test]
    fn it_is_in_front_of_dialogs_and_what_opens_from_it_is_in_front_of_all() {
        let dialog = |id, parent| {
            let props = json!({
                "events": ["mouseDown"],
                "style": [{ "d": sized("300px", "200px") }],
            });

            node(id, "ui.modal", parent, &props)
        };
        let stack = json!({
            "side": "bottom",
            "align": "end",
            "style": [{ "d": { "size": { "width": "100px" } } }],
        });

        // One, three from each other, and more than GPUI puts off inside each other.
        for last in [20, 22, 30] {
            let mut nodes = vec![dialog(20, WINDOW)];

            nodes.extend((21..=last).map(|id| dialog(id, id - 1)));
            nodes.push(node(3, "ui.toast-stack", WINDOW, &stack));
            nodes.push(toast(4, "#0000ff", &json!({ "events": ["mouseDown"] })));

            let mut window = window(nodes);
            let mut pressed = |x, y| {
                told(&mut window);
                window.press(x, y, MouseButton::Left);
                told(&mut window)
            };

            if last < 23 {
                let heard = pressed(250., 180.);

                assert!(heard[0].starts_with("mouseDown 4"), "{last} {heard:?}");
                assert_eq!(heard.len(), 1, "{last} {heard:?}");
            }

            // A dialog that is opened from the toast, and a menu in that.
            window.commit(
                [dialog(5, 4), node(6, "anchored", 5, &json!({}))]
                    .concat()
                    .into(),
            );
            window.draw();
            told(&mut window);
            window.press(20., 20., MouseButton::Left);
            assert!(told(&mut window)[0].starts_with("mouseDown 5"), "{last}");
        }
    }

    #[test]
    fn the_keyboard_opens_the_stack_and_goes_back_once_the_toast_goes() {
        let mut window = stacked(&json!({}));

        window.key("tab");
        window.key("tab");
        assert_eq!(told(&mut window), [r#"hold 3 {"held":true}"#, "blur 2"]);
        window.key("escape");
        assert_eq!(told(&mut window), ["close 5 {}"]);
        // One with no `onClose` leaves the key to what the stack is in.
        window.commit(json!([
            ["props", 5, {}],
            ["props", 3, { "events": ["hold", "keyDown"] }],
        ]));
        window.key("escape");
        assert!(told(&mut window)[0].starts_with("keyDown 3"));
        window.commit(json!([["props", 5, { "exiting": true }]]));
        assert_eq!(told(&mut window), [r#"hold 3 {"held":false}"#, "focus 2"]);
    }

    #[test]
    fn a_stack_takes_no_room_with_toasts_in_it_or_without() {
        let column =
            json!({ "style": [{ "d": { "gap": { "width": "20px", "height": "20px" } } }] });
        let below = json!({ "style": [{ "d": sized("50px", "50px") }] });
        let mut window = window(vec![
            node(2, "view", WINDOW, &column),
            node(3, "ui.toast-stack", 2, &json!({ "side": "bottom" })),
            node(4, "view", 2, &below),
        ]);

        assert_eq!(window.color(25., 5.), RED);
        window.commit(json!([["create", 5, "ui.toast", {}], ["append", 3, 5]]));
        assert_eq!(window.color(25., 5.), RED);
    }

    #[test]
    fn the_next_toast_is_not_open_for_a_pointer_that_was_in_the_last() {
        let mut window = stacked(&json!({}));

        window.hover(240., 170.);
        window.commit(json!([["remove", 3, 4], ["remove", 3, 5]]));
        assert_eq!(
            told(&mut window),
            [r#"hold 3 {"held":true}"#, r#"hold 3 {"held":false}"#]
        );
        window.commit(toast(6, "#0000ff", &json!({})).into());
        rest(&mut window);
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn a_toast_is_a_status_or_an_alert() {
        for (alert, role) in [(false, "Status"), (true, "Alert")] {
            let commit = [
                node(3, "ui.toast-stack", WINDOW, &json!({})),
                toast(
                    4,
                    "#ff0000",
                    &json!({ "alert": alert, "aria-label": "Saved" }),
                ),
            ];
            let read = spoken(&[crate::module], commit.concat().into(), 4);
            let aria = &read["nodes"][read["gpui_focus"].as_str().unwrap()]["aria"];

            assert_eq!(aria["role"], role, "{aria}");
            assert_eq!(aria["label"], "Saved", "{aria}");
        }
    }
}
