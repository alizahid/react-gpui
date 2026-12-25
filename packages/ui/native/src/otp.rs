//! A code that is typed into cells. The whole of it has the keyboard, and this says what a key is
//! for. What the code is then, and which cell is next, is JavaScript's to say, and each cell is a
//! `<View>`.

use react_gpui::{
    Node, edit,
    gpui::{
        AnyElement, App, InteractiveElement, ParentElement, Role, StatefulInteractiveElement,
        Styled, Window, div, prelude::FluentBuilder,
    },
    json,
};

use crate::common::inert;

/// Whether a key does something to a code this long with this cell the next.
fn does(key: &str, at: usize, length: usize) -> bool {
    match key {
        "left" | "home" => at > 0,
        "right" | "end" | "delete" => at < length,
        "backspace" => length > 0,
        _ => false,
    }
}

pub fn otp(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let (disabled, secure) = (node.flag("disabled", cx), node.flag("secure", cx));
    let letters = node.prop("characters", cx) == "alphanumeric";
    let value = node
        .prop("value", cx)
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let length = value.chars().count();
    let at = node.prop("at", cx).as_u64().unwrap_or_default() as usize;
    // Of what is typed or pasted, what can be in a code: `123 456` and `123-456` are one of six.
    let write = move |text: &str, pasted: bool, cx: &mut App| {
        let text: String = (text.chars())
            .filter(|char| char.is_ascii_digit() || letters && char.is_ascii_alphabetic())
            .collect();

        if !text.is_empty() {
            cx.stop_propagation();
            node.send("write", json!({ "text": text, "pasted": pasted }), cx);
        }
    };
    let code = div()
        .id(node.id())
        .flex()
        .items_center()
        .role(if secure {
            Role::PasswordInput
        } else {
            Role::TextInput
        })
        // A code that is not shown is not read out.
        .when(!secure, |code| code.aria_value(value))
        .when(!disabled || focus.is_focused(window), |code| {
            code.track_focus(&focus)
        })
        .when(!disabled, |code| {
            code.on_key_down(move |event, _, cx| {
                let (key, held) = (&event.keystroke, event.keystroke.modifiers);

                if held.control || held.platform {
                    return;
                }
                if !held.modified() && does(&key.key, at, length) {
                    cx.stop_propagation();
                    node.send("key", json!({ "key": key.key }), cx);
                } else if let Some(typed) = &key.key_char {
                    write(typed, false, cx);
                }
            })
            .on_action(move |_: &edit::Paste, _, cx| {
                if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
                    write(&text, true, cx);
                }
            })
        })
        .children(node.contents(window, cx));

    node.view(inert(code, disabled), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json, edit,
        gpui::{ClipboardItem, MouseButton},
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use crate::common::tests::{node, sized, told, window};

    /// A code with the keyboard in it, in a view that hears the keys it leaves.
    fn made(more: &Json) -> Harness {
        let mut props = json!({ "autoFocus": true, "events": ["key", "write"],
            "style": [{ "d": sized("100px", "50px") }] });

        (props.as_object_mut().unwrap()).extend(more.as_object().unwrap().clone());

        let mut window = window(vec![
            node(
                2,
                "view",
                WINDOW,
                &json!({ "events": ["keyDown", "mouseDown"] }),
            ),
            node(3, "ui.otp-input", 2, &props),
        ]);

        told(&mut window);
        window
    }

    /// Whether it took a key, and what it said of it, or else the key went on.
    fn took(window: &mut Harness, key: &'static str) -> Option<String> {
        window.key(key);

        let heard = told(window);

        assert_eq!(heard.len(), 1, "{key} {heard:?}");
        heard
            .into_iter()
            .find(|event| !event.starts_with("keyDown"))
    }

    fn paste(window: &mut Harness, text: &str) -> Vec<String> {
        window.update(|window, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(text.to_owned()));
            window.dispatch_action(Box::new(edit::Paste), cx);
        });
        window.draw();
        told(window)
    }

    #[test]
    fn a_code_takes_digits_and_letters_if_it_is_to() {
        let wrote = |text: &str| Some(format!(r#"write 3 {{"text":"{text}","pasted":false}}"#));
        let mut digits = made(&json!({}));

        assert_eq!(took(&mut digits, "1"), wrote("1"));
        assert_eq!(took(&mut digits, "a"), None);
        assert_eq!(took(&mut digits, "space"), None);
        assert_eq!(took(&mut digits, "enter"), None);

        let mut letters = made(&json!({ "characters": "alphanumeric" }));

        assert_eq!(took(&mut letters, "1"), wrote("1"));
        assert_eq!(took(&mut letters, "a"), wrote("a"));
        assert_eq!(took(&mut letters, "-"), None);
    }

    #[test]
    fn a_paste_has_its_spaces_and_dashes_left_out() {
        let mut window = made(&json!({}));

        assert_eq!(
            paste(&mut window, " 123-456\n"),
            [r#"write 3 {"text":"123456","pasted":true}"#]
        );
        assert_eq!(paste(&mut window, "none"), [""; 0]);
    }

    #[test]
    fn a_key_that_does_nothing_to_the_code_goes_on() {
        let key = |key: &str| Some(format!(r#"key 3 {{"key":"{key}"}}"#));
        // The keys that do something with no code, at its start, in it, and at its end.
        for (value, at, does) in [
            ("", 0, vec![]),
            ("12", 0, vec!["right", "end", "delete", "backspace"]),
            (
                "12",
                1,
                vec!["left", "home", "right", "end", "delete", "backspace"],
            ),
            ("12", 2, vec!["left", "home", "backspace"]),
        ] {
            let mut window = made(&json!({ "value": value, "at": at }));

            for name in ["left", "home", "right", "end", "delete", "backspace"] {
                let wanted = key(name).filter(|_| does.contains(&name));

                assert_eq!(took(&mut window, name), wanted, "{name} at {at} of {value}");
            }
        }
    }

    #[test]
    fn a_code_that_is_off_takes_nothing() {
        let mut window = made(&json!({ "disabled": true, "value": "12", "at": 2 }));

        window.press(10., 10., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);
        window.key("1");
        window.key("backspace");
        assert_eq!(paste(&mut window, "123456"), [""; 0]);
    }

    #[test]
    fn a_code_is_a_field_to_a_screen_reader_and_a_secure_one_does_not_say_it() {
        for (secure, role) in [(false, "TextInput"), (true, "PasswordInput")] {
            let props = json!({ "aria-label": "Code", "secure": secure, "value": "123" });
            let commit = node(3, "ui.otp-input", WINDOW, &props);
            let read = spoken(&[crate::module], commit.into(), 3);
            let aria = &read["nodes"][read["gpui_focus"].as_str().unwrap()]["aria"];

            assert_eq!(aria["role"], role, "{aria}");
            assert_eq!(
                aria["value"],
                if secure { Json::Null } else { json!("123") }
            );
        }
    }
}
