use gpui_base::AccordionTrigger;
use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, InteractiveElement, IntoElement, Modifiers, ParentElement, Styled, Window,
        prelude::FluentBuilder,
    },
    json,
};

use crate::{
    common::{inert, kept, pressable},
    layer::{Place, Placed},
};

/// What opens and closes something else: an item of an accordion, a collapsible, a popover, a
/// dialog or the calendar of a date picker. Only that one is told whether it `clears`, which is
/// whether it has a date in it.
pub fn trigger(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let disabled = node.flag("disabled", cx);
    let open = node.flag("open", cx);
    let clears = node.prop("clears", cx).as_bool().filter(|_| !disabled);
    let trigger = AccordionTrigger::new(node.id())
        .flex()
        .items_center()
        .open(open)
        .disabled(disabled)
        .on_change(move |open, _, _, cx| node.send("change", json!({ "open": open }), cx))
        .children(node.contents(window, cx))
        .track_focus(&focus)
        .when_some(clears, |trigger, clears| {
            trigger.on_key_down(move |event, window, cx| {
                let held = event.keystroke.modifiers;

                // A field inside it has these keys for itself.
                if !focus.is_focused(window) {
                    return;
                }

                match event.keystroke.key.as_str() {
                    "down" if !open && (!held.modified() || held == Modifiers::alt()) => {
                        node.send("change", json!({ "open": true }), cx);
                    }
                    "backspace" | "delete" if clears && !held.modified() => {
                        node.send("clear", json!({}), cx);
                    }
                    _ => return,
                }
                cx.stop_propagation();
            })
        });

    let element = node.view(
        kept(pressable(inert(trigger, disabled), node, cx)),
        window,
        cx,
    );

    // Only what floats is placed at it.
    if node.prop("anchor", cx).is_null() {
        return element;
    }

    Placed {
        element,
        place: Place::of(node, cx),
        focus: None,
        hovered: None,
    }
    .into_any_element()
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use crate::common::tests::{node, told, window};

    /// The trigger of a date picker, in a view that hears the keys it leaves.
    fn made(more: &[(&str, Json)]) -> Harness {
        let mut props = json!({
            "autoFocus": true,
            "clears": true,
            "events": ["change", "clear", "keyDown"],
            "role": "ComboBox",
        });

        for (name, value) in more {
            props[name] = value.clone();
        }

        window(vec![
            node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
            node(3, "ui.trigger", 2, &props),
        ])
    }

    /// What it tells of these keys, and which of them get past it.
    fn does(window: &mut Harness, keys: &[&'static str]) -> Vec<String> {
        keys.iter()
            .flat_map(|&key| {
                window.key(key);
                told(window)
            })
            .filter(|heard| heard != "keyDown 3")
            .collect()
    }

    #[test]
    fn a_date_picker_opens_by_down_and_is_cleared_by_delete() {
        let mut window = made(&[]);

        told(&mut window);
        assert_eq!(
            does(&mut window, &["down", "alt-down", "backspace", "delete"]),
            [
                r#"change 3 {"open":true}"#,
                r#"change 3 {"open":true}"#,
                "clear 3 {}",
                "clear 3 {}"
            ]
        );
    }

    #[test]
    fn a_key_the_trigger_has_no_use_for_goes_on() {
        let passes = |more: &[(&str, Json)], keys: &[&'static str]| {
            let mut window = made(more);

            told(&mut window);
            assert_eq!(
                does(&mut window, keys),
                vec!["keyDown 2"; keys.len()],
                "{more:?}"
            );
        };

        passes(&[], &["shift-down", "cmd-backspace", "up", "a"]);
        passes(&[("clears", json!(false))], &["backspace", "delete"]);
        passes(&[("open", json!(true))], &["down"]);
        // Every other trigger is a button.
        passes(&[("clears", Json::Null)], &["down", "delete"]);
    }

    #[test]
    fn a_date_picker_that_is_off_is_not_cleared() {
        let mut window = made(&[]);

        window.commit(json!([["props", 3, {
            "clears": true,
            "disabled": true,
            "events": ["change", "clear"],
        }]]));
        told(&mut window);
        assert_eq!(does(&mut window, &["down", "delete"]), ["keyDown 2"; 2]);
    }

    #[test]
    fn a_screen_reader_can_open_it_and_close_it() {
        for (kind, props, wanted) in [
            ("ui.trigger", json!({ "open": false }), Some("Expand")),
            ("ui.trigger", json!({ "open": true }), Some("Collapse")),
            (
                "ui.trigger",
                json!({ "open": false, "disabled": true }),
                None,
            ),
            (
                "ui.button",
                json!({ "aria-expanded": false }),
                Some("Expand"),
            ),
            ("ui.button", json!({}), None),
        ] {
            let commit = node(2, kind, WINDOW, &props);
            let tree = spoken(&[crate::module], commit.into(), 2);
            let trigger = tree["nodes"].as_object().unwrap().values();
            let trigger = trigger
                .map(|node| &node["aria"])
                .find(|aria| aria["role"] == "Button")
                .unwrap();
            let asks = trigger["on_action"].as_array().cloned().unwrap_or_default();
            let found = ["Expand", "Collapse"]
                .into_iter()
                .find(|&name| asks.contains(&json!(name)));

            assert_eq!(found, wanted, "{tree}");
        }
    }

    #[test]
    fn a_screen_reader_hears_the_date_as_the_value() {
        let props = json!({
            "aria-label": "Due",
            "aria-value": "Saturday, December 26, 2026",
            "clears": true,
            "open": false,
            "role": "ComboBox",
        });
        let tree = spoken(
            &[crate::module],
            Json::Array(node(2, "ui.trigger", WINDOW, &props)),
            2,
        );
        let id = tree["gpui_focus"].to_string();
        let said = &tree["nodes"][id.trim_matches('"')]["aria"];

        assert_eq!(said["role"], "ComboBox", "{tree}");
        assert_eq!(said["label"], "Due");
        assert_eq!(said["value"], "Saturday, December 26, 2026");
        assert_eq!(said["expanded"], false);
    }
}
