use react_gpui::{
    Node,
    gpui::{AnyElement, App, InteractiveElement, Modifiers, ParentElement, Styled, Window, div},
    json,
};

/// What the days of a month are in, or the months or years to choose from. It takes the keys that
/// move between them, and JavaScript says which one each goes to.
///
/// gpui-base's `Calendar` has the keyboard as a whole and moves a mark in it, which a screen reader
/// is not told of. Here the day itself has it.
pub fn calendar(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let calendar = div()
        .id(node.id())
        .flex()
        .flex_col()
        .on_key_down(move |event, _, cx| {
            let (key, modifiers) = (event.keystroke.key.as_str(), event.keystroke.modifiers);
            let taken = match key {
                "left" | "right" | "up" | "down" | "home" | "end" => !modifiers.modified(),
                "pageup" | "pagedown" => !Modifiers {
                    shift: false,
                    ..modifiers
                }
                .modified(),
                _ => false,
            };

            // A day that is off may still have the keyboard.
            if taken && !node.flag("disabled", cx) {
                node.send("key", json!({ "key": key, "shift": modifiers.shift }), cx);
                cx.stop_propagation();
            }
        })
        .children(node.contents(window, cx));

    node.view(calendar, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        harness::{WINDOW, spoken},
    };

    use super::*;
    use crate::common::tests::{node, told, window};

    #[test]
    fn it_takes_the_keys_that_move_in_it_and_no_other() {
        let mut window = window(vec![
            node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
            node(3, "ui.calendar", 2, &json!({ "events": ["key"] })),
            node(4, "ui.button", 3, &json!({ "events": ["click"] })),
        ]);

        window.key("tab");
        told(&mut window);

        for key in [
            "left", "right", "up", "down", "home", "end", "pageup", "pagedown",
        ] {
            window.key(key);
            assert_eq!(
                told(&mut window),
                [format!(r#"key 3 {{"key":"{key}","shift":false}}"#)]
            );
        }

        for key in ["pageup", "pagedown"] {
            window.key(Box::leak(format!("shift-{key}").into_boxed_str()));
            assert_eq!(
                told(&mut window),
                [format!(r#"key 3 {{"key":"{key}","shift":true}}"#)]
            );
        }

        // Shortcuts of the app's, and what is nobody's here.
        for key in [
            "shift-left",
            "cmd-right",
            "alt-up",
            "ctrl-end",
            "cmd-pagedown",
            "a",
            "escape",
        ] {
            window.key(key);
            assert_eq!(told(&mut window), ["keyDown 2"], "{key}");
        }

        window.key("enter");
        assert_eq!(told(&mut window), ["keyDown 2", "click 4"]);

        window.commit(json!([["props", 3, { "disabled": true, "events": ["key"] }]]));
        window.key("left");
        assert_eq!(told(&mut window), ["keyDown 2"]);
    }

    /// The parts that `calendar.tsx` draws a day in, with the props that it gives them.
    #[test]
    fn a_day_is_heard_with_its_whole_date_and_whether_it_is_chosen() {
        let day = json!({
            "aria-label": "Saturday, December 26, 2026",
            "aria-toggled": true,
            "selected": true,
        });
        let read = spoken(
            &[crate::module],
            [
                node(
                    2,
                    "ui.calendar",
                    WINDOW,
                    &json!({ "aria-label": "December 2026", "role": "Grid" }),
                ),
                node(3, "view", 2, &json!({ "role": "Row" })),
                node(4, "ui.button", 3, &day),
            ]
            .concat()
            .into(),
            4,
        );
        let aria = |id: &Json| &read["nodes"][id.as_str().unwrap()]["aria"];
        let around = |inner: &Json| {
            let mut nodes = read["nodes"].as_object().unwrap().iter();
            let (id, _) = nodes
                .find(|(_, node)| node["children"][0] == *inner)
                .unwrap();

            Json::from(id.as_str())
        };
        let day = &read["gpui_focus"];
        let row = around(day);

        assert_eq!(aria(day)["label"], "Saturday, December 26, 2026");
        assert_eq!(aria(day)["toggled"], "True");
        assert_eq!(aria(&row)["role"], "Row");
        assert_eq!(aria(&around(&row))["role"], "Grid");
        assert_eq!(aria(&around(&row))["label"], "December 2026");
    }
}
