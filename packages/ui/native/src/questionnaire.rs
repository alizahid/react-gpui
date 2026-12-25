use gpui_base::input::Enter;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, InteractiveElement, KeyDownEvent, ParentElement, Styled, Window, div},
    json,
};

use crate::{common::in_field, layer::focused_in};

/// What the questions are in. JavaScript knows the questions, and which `keys` do something now.
/// Those are taken here, as a key cannot wait for it to say.
///
/// gpui-base takes them before what has the keyboard hears them, whatever that is. Here that is so
/// only while JavaScript says that it is `at` a choice or the field of the question. All else that
/// is in it has its keys first.
pub fn questionnaire(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let hears = move |first: bool, event: &KeyDownEvent, window: &mut Window, cx: &mut App| {
        let (key, modifiers) = (event.keystroke.key.as_str(), event.keystroke.modifiers);
        let key = match modifiers.number_of_modifiers() {
            0 => key.to_owned(),
            1 if modifiers.secondary(cx) => format!("secondary-{key}"),
            _ => return,
        };

        if first != node.prop("at", cx).is_string()
            || event.prefer_character_input
            || event.keystroke.is_ime_in_progress()
            || !takes(node, &key, window, cx)
        {
            return;
        }

        // One that is held down does so once.
        if !event.is_held {
            node.send("key", json!({ "key": key }), cx);
        }

        cx.stop_propagation();
    };
    let questions = div()
        .id(node.id())
        .flex()
        .flex_col()
        .capture_key_down(move |event, window, cx| hears(true, event, window, cx))
        .on_key_down(move |event, window, cx| hears(false, event, window, cx))
        // Return is an action in a field, and no key is heard then.
        .capture_action(move |action: &Enter, window, cx| {
            let key = if action.secondary {
                "secondary-enter"
            } else {
                "enter"
            };

            if !action.shift && takes(node, key, window, cx) {
                node.send("key", json!({ "key": key }), cx);
                cx.stop_propagation();
            }
        })
        .children(node.contents(window, cx));

    node.view(questions, window, cx)
}

/// Whether a key does something, and is not for something else in it.
fn takes(node: Node, key: &str, window: &Window, cx: &App) -> bool {
    let keys = node.prop("keys", cx);

    // A field has the keyboard that is not the question's, or that JavaScript has yet to hear of.
    in_field(window) == (node.prop("at", cx) == "input")
        && !focused_in(node, window, cx)
        && keys
            .as_array()
            .is_some_and(|keys| keys.contains(&key.into()))
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::Keystroke,
        harness::{Harness, WINDOW, spoken},
    };

    use super::*;
    use crate::common::tests::{node, told, window};

    /// The questions, in a view that hears the keys that are left, with a radio that is chosen and
    /// has the keyboard, a field and a button.
    fn made(at: &Json, keys: &[&str]) -> Harness {
        let hears = json!({ "events": ["change", "click"] });
        let mut window = window(vec![
            node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
            node(3, "ui.questionnaire", 2, &props(at, keys)),
            node(4, "ui.radio-group", 3, &json!({})),
            node(
                5,
                "ui.radio",
                4,
                &json!({ "autoFocus": true, "checked": true, "events": ["change", "click"] }),
            ),
            node(6, "ui.radio", 4, &hears),
            node(7, "ui.input", 3, &hears),
            node(8, "ui.button", 3, &hears),
        ]);

        told(&mut window);
        window
    }

    fn props(at: &Json, keys: &[&str]) -> Json {
        json!({ "at": at, "keys": keys, "events": ["key"] })
    }

    fn does(window: &mut Harness, key: &'static str) -> Vec<String> {
        window.key(key);
        told(window)
    }

    #[test]
    fn a_key_that_does_something_is_taken_before_the_choice_that_has_the_keyboard() {
        let mut window = made(&"choice".into(), &["enter", "down", "a", "secondary-enter"]);
        let secondary = if cfg!(target_os = "macos") {
            "cmd-enter"
        } else {
            "ctrl-enter"
        };

        // The group would go to the next radio by one, and the radio is pressed by the other.
        assert_eq!(does(&mut window, "down"), [r#"key 3 {"key":"down"}"#]);
        assert_eq!(does(&mut window, "enter"), [r#"key 3 {"key":"enter"}"#]);
        assert_eq!(does(&mut window, "a"), [r#"key 3 {"key":"a"}"#]);
        assert_eq!(
            does(&mut window, secondary),
            [r#"key 3 {"key":"secondary-enter"}"#]
        );
    }

    #[test]
    fn a_key_that_is_held_down_does_so_once() {
        let mut window = made(&"choice".into(), &["down"]);

        window.input(KeyDownEvent {
            keystroke: Keystroke::parse("down").unwrap(),
            is_held: true,
            prefer_character_input: false,
        });
        // The group does not have it either.
        assert_eq!(told(&mut window), Vec::<String>::new());
    }

    #[test]
    fn a_key_that_does_nothing_goes_on() {
        let mut window = made(&"choice".into(), &["enter", "a"]);

        for key in ["b", "shift-a", "cmd-a", "alt-enter", "left"] {
            // The group takes the arrow keys.
            let left: &[&str] = if key == "left" {
                &["change 6 {\"checked\":true}"]
            } else {
                &["keyDown 2"]
            };

            assert_eq!(does(&mut window, key), left, "{key}");
        }
    }

    #[test]
    fn what_else_is_in_it_has_its_own_keys_first() {
        let mut window = made(&Json::Null, &["a", "left"]);

        window.commit(
            [
                node(9, "ui.calendar", 3, &json!({ "events": ["key"] })),
                node(10, "ui.button", 9, &json!({})),
            ]
            .concat()
            .into(),
        );
        window.call("focus", json!({ "id": 10 }));
        told(&mut window);

        assert_eq!(
            does(&mut window, "left"),
            [r#"key 9 {"key":"left","shift":false}"#]
        );
        assert_eq!(does(&mut window, "a"), [r#"key 3 {"key":"a"}"#]);
    }

    #[test]
    fn letters_are_typed_in_a_field() {
        // One that is not the question's, or that JavaScript has not heard of yet.
        let mut window = made(&Json::Null, &["a", "enter"]);

        window.key("tab");
        told(&mut window);
        assert_eq!(
            does(&mut window, "a"),
            ["keyDown 2", r#"change 7 {"value":"a"}"#]
        );

        // And the question's own has all but those that JavaScript names.
        window.commit(json!([[
            "props",
            3,
            props(&"input".into(), &["enter", "up"])
        ]]));
        assert_eq!(
            does(&mut window, "b"),
            ["keyDown 2", r#"change 7 {"value":"ab"}"#]
        );
        assert_eq!(does(&mut window, "enter"), [r#"key 3 {"key":"enter"}"#]);
        assert_eq!(does(&mut window, "up"), [r#"key 3 {"key":"up"}"#]);
        assert_eq!(does(&mut window, "down"), ["keyDown 2"]);
    }

    /// What `questionnaire.tsx` goes by: it hears of a press before it hears what it changed.
    #[test]
    fn a_press_on_a_radio_is_heard_before_its_change_and_on_a_chosen_one_alone() {
        let mut window = made(&Json::Null, &[]);

        assert_eq!(does(&mut window, "space"), ["keyDown 2", "click 5"]);
        window.call("focus", json!({ "id": 6 }));
        told(&mut window);
        assert_eq!(
            does(&mut window, "space"),
            ["keyDown 2", "click 6", r#"change 6 {"checked":true}"#]
        );
    }

    #[test]
    fn a_question_is_a_group_that_has_the_keyboard_as_it_comes() {
        let tree = spoken(
            &[crate::module],
            Json::Array(
                [
                    node(2, "ui.questionnaire", WINDOW, &json!({ "role": "Form" })),
                    node(
                        3,
                        "view",
                        2,
                        &json!({
                            "aria-description": "This has to be answered, 2 / 5",
                            "aria-label": "How big is the team?",
                            "focusable": true,
                            "role": "Group",
                            "tabIndex": -1,
                        }),
                    ),
                    node(4, "paragraph", 3, &json!({ "role": "Alert" })),
                    vec![
                        json!(["create", 5, "raw"]),
                        json!(["text", 5, "This has to be answered"]),
                        json!(["append", 4, 5]),
                    ],
                ]
                .concat(),
            ),
            3,
        );
        let id = tree["gpui_focus"].to_string();
        let said = &tree["nodes"][id.trim_matches('"')]["aria"];

        assert_eq!(said["role"], "Group", "{tree}");
        assert_eq!(said["label"], "How big is the team?");
        assert_eq!(said["description"], "This has to be answered, 2 / 5");

        // And what is wrong is said as it comes.
        let alert = tree["nodes"]
            .as_object()
            .and_then(|nodes| nodes.values().find(|node| node["aria"]["role"] == "Alert"));

        assert!(alert.is_some(), "{tree}");
        assert!(
            tree.to_string().contains("This has to be answered\""),
            "{tree}"
        );
    }
}
