//! A time that is typed a part at a time. The whole of it has the keyboard, and this says what a
//! key is for, with the part that is selected and the ones beside it. What the time is then is
//! JavaScript's to say.

use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, InteractiveElement, Modifiers, ParentElement, Role,
        StatefulInteractiveElement, Styled, Window, accesskit::ActionData, div,
        prelude::FluentBuilder,
    },
    json,
};

use crate::common::{inert, members};

pub fn time(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let disabled = node.flag("disabled", cx);
    let selected = node.prop("part", cx);
    let parts: Vec<_> = members(node, "ui.time-field-segment", "ui.time-field", cx)
        .into_iter()
        .map(|part| part.prop("part", cx))
        .collect();
    let at = parts.iter().position(|part| *part == selected);
    // What is in a window behind another is to have the keyboard again where it was.
    let left = window.is_window_active() && !focus.is_focused(window) && !node.copied(cx);

    // The keyboard comes to the first of them, and goes there from one that is taken away.
    if (left || at.is_none())
        && at != Some(0)
        && let Some(first) = parts.first()
    {
        node.send("select", json!({ "part": first }), cx);
    }

    let time = div()
        .id(node.id())
        .flex()
        .items_center()
        .role(Role::TimeInput)
        .when_some(node.prop("value", cx).as_str(), |time, value| {
            time.aria_value(value.to_owned())
        })
        .when(!disabled || focus.is_focused(window), |time| {
            time.track_focus(&focus)
        })
        .when(!disabled, |time| {
            time.on_key_down(move |event, _, cx| {
                let (key, held) = (&event.keystroke, event.keystroke.modifiers);
                let next = at.and_then(|at| parts.get(at + 1));
                let previous = at.and_then(|at| parts.get(at.checked_sub(1)?));
                // Tab goes through the parts first, and leaves from the last of them.
                let to = match key.key.as_str() {
                    "right" | "tab" if !held.modified() => next,
                    "left" if !held.modified() => previous,
                    "tab" if held == Modifiers::shift() => previous,
                    _ => None,
                };

                if let Some(to) = to {
                    cx.stop_propagation();
                    node.send("select", json!({ "part": to }), cx);
                    return;
                }

                let period = selected == "period";
                // With Shift too, which types a digit where the keys are French.
                let typed = (key.key_char.as_deref())
                    .filter(|_| !held.control && !held.alt && !held.platform)
                    .map(str::to_lowercase);
                let typed = typed.filter(|typed| match typed.as_str() {
                    "a" | "p" => period,
                    typed => {
                        !period
                            && typed.len() == 1
                            && typed.starts_with(|c: char| c.is_ascii_digit())
                    }
                });
                let does = match key.key.as_str() {
                    key @ ("up" | "down" | "backspace" | "delete") if !held.modified() => {
                        Some(key.to_owned())
                    }
                    _ => typed,
                };

                if let Some(key) = does {
                    cx.stop_propagation();
                    node.send("edit", json!({ "key": key, "next": next }), cx);
                }
            })
        })
        .children(node.contents(window, cx));

    node.view(inert(time, disabled), window, cx)
}

/// It has no keyboard of its own, and a screen reader is told that it does while it is selected.
pub fn segment(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let step = |by: i32| {
        move |_: Option<&ActionData>, _: &mut Window, cx: &mut App| {
            node.send("step", json!({ "by": by }), cx);
        }
    };
    let segment = div()
        .id(node.id())
        .flex()
        .flex_col()
        .role(Role::SpinButton)
        .when(node.flag("selected", cx), |segment| {
            segment.aria_active_descendant()
        })
        .when(!node.flag("disabled", cx), |segment| {
            segment
                .on_a11y_action(AccessibleAction::Increment, step(1))
                .on_a11y_action(AccessibleAction::Decrement, step(-1))
        })
        .children(node.contents(window, cx));

    node.view(segment, window, cx)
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

    /// A field of these parts with one of them selected, one of them in a view of its own, between
    /// two buttons. It is in a view that hears the keys it leaves.
    fn made(part: &str) -> Harness {
        let field = json!({ "autoFocus": true, "part": part,
            "events": ["blur", "edit", "select"], "style": [{ "d": sized("100px", "50px") }] });
        let button = json!({ "events": ["focus"] });
        let mut window = window(vec![
            node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
            node(3, "ui.button", 2, &button),
            node(4, "ui.time-field", 2, &field),
            node(5, "ui.time-field-segment", 4, &json!({ "part": "hour" })),
            node(6, "view", 4, &json!({})),
            node(7, "ui.time-field-segment", 6, &json!({ "part": "minute" })),
            node(8, "ui.time-field-segment", 4, &json!({ "part": "period" })),
            node(9, "ui.button", 2, &button),
        ]);

        told(&mut window);
        window
    }

    /// What it said of a key, or nothing if it went on to what is around the field.
    fn took(window: &mut Harness, key: &'static str) -> Option<String> {
        window.key(key);

        let heard = told(window);

        assert_eq!(heard.len(), 1, "{key} {heard:?}");
        heard
            .into_iter()
            .find(|event| !event.starts_with("keyDown"))
    }

    #[test]
    fn the_keyboard_goes_through_the_parts_and_on_from_the_last() {
        let to = |part: &str| Some(format!(r#"select 4 {{"part":"{part}"}}"#));

        for (part, key, next) in [
            ("hour", "right", to("minute")),
            ("hour", "tab", to("minute")),
            ("hour", "left", None),
            ("minute", "right", to("period")),
            ("minute", "left", to("hour")),
            ("minute", "shift-tab", to("hour")),
            ("period", "shift-tab", to("minute")),
            ("period", "right", None),
        ] {
            assert_eq!(took(&mut made(part), key), next, "{key} in {part}");
        }

        for (part, key, next) in [
            ("period", "tab", "focus 9"),
            ("hour", "shift-tab", "focus 3"),
        ] {
            let mut window = made(part);

            window.key(key);
            assert!(
                told(&mut window).contains(&next.to_owned()),
                "{key} in {part}"
            );
        }
    }

    #[test]
    fn the_keyboard_comes_to_the_first_part_and_goes_there_from_one_that_is_gone() {
        let first = r#"select 4 {"part":"hour"}"#.to_owned();
        let mut window = made("minute");

        window.commit(json!([["remove", 4, 6]]));
        assert_eq!(told(&mut window)[0], first);

        let mut window = made("minute");
        let other = window.open(20, 100.);

        // It is there again once its window is.
        (window.cx)
            .update_window(other, |_, window, _| window.activate_window())
            .unwrap();
        window.draw();

        let heard = told(&mut window);

        assert!(heard.contains(&"blur 4".to_owned()), "{heard:?}");
        assert!(!heard.contains(&first), "{heard:?}");

        let mut window = made("minute");

        window.press(290., 190., MouseButton::Left);
        assert!(told(&mut window).contains(&first));
    }

    #[test]
    fn a_part_takes_the_keys_that_are_for_it() {
        let edit =
            |key: &str, next: &str| Some(format!(r#"edit 4 {{"key":"{key}","next":{next}}}"#));

        for key in ["up", "down", "backspace", "delete", "7"] {
            assert_eq!(took(&mut made("hour"), key), edit(key, r#""minute""#));
        }
        for key in ["a", "p", "up"] {
            assert_eq!(took(&mut made("period"), key), edit(key, "null"));
        }
        for (part, key) in [
            ("hour", "a"),
            ("hour", "x"),
            ("hour", "enter"),
            ("hour", "alt-up"),
            ("period", "7"),
        ] {
            assert_eq!(took(&mut made(part), key), None, "{key} in {part}");
        }
    }

    #[test]
    fn a_screen_reader_is_at_the_part_that_is_selected() {
        let minute = json!({ "part": "minute", "aria-label": "minute", "aria-numeric-value": 5,
            "aria-min-numeric-value": 0, "aria-max-numeric-value": 59, "selected": true });
        let commit = [
            node(
                3,
                "ui.time-field",
                WINDOW,
                &json!({ "aria-label": "Start", "value": "09:05" }),
            ),
            node(
                4,
                "ui.time-field-segment",
                3,
                &json!({ "part": "hour", "aria-label": "hour" }),
            ),
            node(5, "ui.time-field-segment", 3, &minute),
        ];
        let read = spoken(&[crate::module], commit.concat().into(), 3);
        let of = |id: &Json| &read["nodes"][id.as_str().unwrap()]["aria"];

        // The keyboard is with the whole of it.
        let field = of(&read["gpui_focus"]);

        assert_eq!(field["role"], "TimeInput");
        assert_eq!(field["value"], "09:05");

        let part = of(&read["active_descendant_focus"]);

        assert_eq!(part["role"], "SpinButton");
        assert_eq!(part["label"], "minute");
        assert_eq!(part["numeric_value"], 5.);
        assert_eq!(part["max_numeric_value"], 59.);
    }
}
