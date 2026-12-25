//! A field for a number: the text field of `input.rs` with the keys that step it, and the buttons
//! beside it. What the number is, and what a step makes of it, is JavaScript's to say.

use gpui_base::{Button, input::InputState};
use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, InteractiveElement, Modifiers, MouseButton,
        ParentElement, Role, StatefulInteractiveElement, Styled, Window, prelude::FluentBuilder,
    },
    json,
};

use crate::{
    common::kept,
    input::{field, frame},
};

pub fn number(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let written = field(node, InputState::new, window, cx);
    let step = move |by: i32, cx: &mut App| node.send("step", json!({ "by": by }), cx);
    let steps = !node.copied(cx) && !node.flag("disabled", cx) && !node.flag("readOnly", cx);
    let frame = frame(node, &written, None, window, cx)
        .items_center()
        .role(Role::SpinButton)
        .when_some(node.prop("step", cx).as_f64(), |frame, step| {
            frame.aria_numeric_value_step(step)
        })
        .when(steps, |frame| {
            frame
                .on_key_down(move |event, _, cx| {
                    let held = event.keystroke.modifiers;
                    let by: i32 = match event.keystroke.key.as_str() {
                        "up" => 1,
                        "down" => -1,
                        "pageup" => 10,
                        "pagedown" => -10,
                        _ => return,
                    };

                    if !held.modified() {
                        step(by, cx);
                    } else if held == Modifiers::shift() && by.abs() == 1 {
                        step(by * 10, cx);
                    } else {
                        return;
                    }
                    cx.stop_propagation();
                })
                .on_a11y_action(AccessibleAction::Increment, move |_, _, cx| step(1, cx))
                .on_a11y_action(AccessibleAction::Decrement, move |_, _, cx| step(-1, cx))
        });

    node.view(frame, window, cx)
}

/// One of the buttons. The keyboard has the arrow keys, so Tab does not stop at it.
pub fn button(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let button = Button::new(node.id())
        .disabled(node.flag("disabled", cx))
        .focusable(false)
        // A press on it leaves the keyboard where it is until it is let go.
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .on_click(move |_, _, cx| node.send("step", json!({}), cx))
        .children(node.contents(window, cx));

    node.view(kept(button), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::MouseButton,
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use crate::common::tests::{node, sized, told, window};

    /// A field with 5 in it, in a view that hears the keys it leaves, and a button.
    fn made(more: &Json) -> Harness {
        let mut props = json!({ "autoFocus": true, "events": ["blur", "change", "step"],
            "value": "5", "style": [{ "d": sized("100px", "50px") }] });
        let button = json!({ "events": ["step"], "style": [{ "d": sized("50px", "50px") }] });

        (props.as_object_mut().unwrap()).extend(more.as_object().unwrap().clone());

        let mut window = window(vec![
            node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
            node(3, "ui.number-input-field", 2, &props),
            node(4, "ui.number-input-button", WINDOW, &button),
        ]);

        told(&mut window);
        window
    }

    #[test]
    fn the_arrows_and_the_page_keys_step_a_number_and_go_no_further() {
        let mut window = made(&json!({}));

        for (key, by) in [
            ("up", 1),
            ("down", -1),
            ("shift-up", 10),
            ("shift-down", -10),
            ("pageup", 10),
            ("pagedown", -10),
        ] {
            window.key(key);
            assert_eq!(
                told(&mut window),
                [format!(r#"step 3 {{"by":{by}}}"#)],
                "{key}"
            );
        }

        for key in ["alt-up", "escape", "shift-pageup"] {
            window.key(key);

            let heard = told(&mut window);

            assert_eq!(heard.len(), 1, "{key} {heard:?}");
            assert!(heard[0].starts_with("keyDown 2"), "{key} {heard:?}");
        }
    }

    #[test]
    fn one_that_is_only_read_leaves_the_keys_to_what_is_around_it() {
        let mut window = made(&json!({ "readOnly": true }));

        window.key("up");
        assert!(told(&mut window)[0].starts_with("keyDown 2"));
    }

    #[test]
    fn a_press_on_a_button_steps_it_and_leaves_the_keyboard_in_the_field() {
        let mut window = made(&json!({}));

        window.press(25., 75., MouseButton::Left);
        assert_eq!(told(&mut window), ["step 4 {}"]);
        window.commit(json!([["props", 4, { "disabled": true, "events": ["step"],
            "style": [{ "d": sized("50px", "50px") }] }]]));
        window.press(25., 75., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn a_number_is_a_spin_button_to_a_screen_reader() {
        let props = json!({ "aria-label": "Copies", "aria-numeric-value": 5,
            "aria-min-numeric-value": 1, "aria-max-numeric-value": 9, "step": 2, "value": "5" });
        let commit = node(3, "ui.number-input-field", WINDOW, &props);
        let read = spoken(&[crate::module], commit.into(), 3);
        let aria = &read["nodes"][read["gpui_focus"].as_str().unwrap()]["aria"];

        assert_eq!(aria["role"], "SpinButton", "{aria}");
        assert_eq!(aria["label"], "Copies", "{aria}");
        assert_eq!(aria["value"], "5", "{aria}");
        for (name, value) in [
            ("numeric_value", 5.),
            ("min_numeric_value", 1.),
            ("max_numeric_value", 9.),
            ("numeric_value_step", 2.),
        ] {
            assert_eq!(aria[name], value, "{name} {aria}");
        }
    }
}
