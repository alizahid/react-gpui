//! The keyboard of a tree, and the press of a row in it. gpui-base's keeps the items and draws
//! their rows by a closure. Here the rows are React's, in a list of core's, so JavaScript says
//! where each key goes: it has the rows that are not drawn too.

use std::{cell::Cell, rc::Rc};

use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, FocusHandle, InteractiveElement, Keystroke, Modifiers,
        ParentElement, StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder,
    },
    json,
};

use crate::common::{around, kept, taken};

/// What a tree has the keyboard by, which a press on a row of it asks for too.
fn keyboard(tree: Node, cx: &mut App) -> FocusHandle {
    tree.keep(cx, |cx| cx.focus_handle())
}

/// What JavaScript was last told: whether it has the keyboard, and whether that is in use.
type Told = Rc<Cell<(bool, bool)>>;

pub fn tree(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let own = keyboard(node, cx);
    let focus = node.focus(Some(own), window, cx);
    let has = focus.is_focused(window);
    let now = (has, has && window.last_input_was_keyboard());

    if !node.flag("disabled", cx) && node.keep(cx, |_| Told::default()).replace(now) != now {
        node.send("keyboard", json!({ "has": now.0, "shown": now.1 }), cx);
    }

    let element = div()
        .id(node.id())
        .flex()
        .flex_col()
        .track_focus(&focus)
        .on_key_down(move |event, window, cx| {
            // A field in a row has its own keys.
            if !focus.is_focused(window) || node.flag("disabled", cx) {
                return;
            }

            let multiple = node.flag("multiple", cx);
            let Some((key, text)) = wanted(&event.keystroke, multiple, node.flag("typing", cx), cx)
            else {
                return;
            };

            cx.stop_propagation();

            // One that is held down would open and close it again and again.
            if !(event.is_held && matches!(key, "enter" | "space")) {
                let shift = event.keystroke.modifiers.shift;

                node.send(
                    "key",
                    json!({ "key": key, "shift": shift, "text": text }),
                    cx,
                );
            }
        })
        .children(node.contents(window, cx));

    node.view(element, window, cx)
}

/// What a key is to a tree, and what it types, if it is one that a tree takes. `*` opens all that
/// is beside a row, whether or not there is anything to type for.
fn wanted<'a>(
    keystroke: &'a Keystroke,
    multiple: bool,
    typing: bool,
    cx: &App,
) -> Option<(&'a str, Option<&'a str>)> {
    let Keystroke {
        key,
        key_char,
        modifiers,
    } = keystroke;
    let bare = !modifiers.modified();
    let shifted = !Modifiers {
        shift: false,
        ..*modifiers
    }
    .modified();

    match key.as_str() {
        "up" | "down" | "home" | "end" | "pageup" | "pagedown" if bare || shifted && multiple => {
            Some((key, None))
        }
        "left" | "right" | "enter" | "space" if bare => Some((key, None)),
        "a" if multiple && *modifiers == Modifiers::secondary_key(cx) => Some(("all", None)),
        _ => {
            let text = key_char.as_deref()?;

            (shifted && !text.contains(char::is_control) && (typing || text == "*"))
                .then_some(("text", Some(text)))
        }
    }
}

pub fn item(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let number = |name: &str| node.prop(name, cx).as_u64().unwrap_or(1) as usize;
    let (position, count) = (number("position"), number("count"));
    let element = div()
        .id(node.id())
        .flex()
        .items_center()
        // AccessKit counts from none.
        .aria_position_in_set(position.saturating_sub(1))
        .aria_size_of_set(count)
        .when(node.flag("active", cx), |item| {
            item.aria_active_descendant()
        })
        .on_click(move |event, window, cx| {
            let focus = around(node, "ui.tree", cx).map(|tree| keyboard(tree, cx));

            if focus.is_none_or(|focus| !taken(node, event, &focus, window, cx)) {
                let modifiers = event.modifiers();
                let held = json!({
                    "secondary": modifiers.secondary(cx),
                    "shift": modifiers.shift,
                });

                node.send("press", held, cx);
            }
        })
        // By itself GPUI would press the middle of it, which may be out of sight.
        .on_a11y_action(AccessibleAction::Click, move |_, window, cx| {
            if let Some(tree) = around(node, "ui.tree", cx) {
                window.focus(&keyboard(tree, cx), cx);
            }

            node.send("press", json!({ "secondary": false, "shift": false }), cx);
        })
        // On Windows a screen reader has these in place of a press for what opens and closes.
        .when_some(node.prop("aria-expanded", cx).as_bool(), |item, open| {
            item.on_a11y_action(
                if open {
                    AccessibleAction::Collapse
                } else {
                    AccessibleAction::Expand
                },
                move |_, _, cx| node.send("turn", json!({}), cx),
            )
        })
        .children(node.contents(window, cx));

    node.view(kept(element), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::MouseButton,
        harness::{Harness, WINDOW, spoken},
    };

    use super::*;
    use crate::common::tests::{node, sized, told, window};

    const ALL: &str = if cfg!(target_os = "macos") {
        "cmd-a"
    } else {
        "ctrl-a"
    };

    /// A tree with two rows of 40, the first with a button and a field in it, and a button after.
    fn files(props: Json) -> Vec<Vec<Json>> {
        let mut tree = json!({
            "events": ["key", "keyboard", "keyDown"],
            "role": "Tree",
            "style": [{ "d": sized("200px", "100px") }],
        });

        for (name, value) in props.as_object().unwrap() {
            tree[name] = value.clone();
        }

        let row = |id: u32, position: u32| {
            let props = json!({
                "active": position == 2,
                "aria-expanded": position == 1,
                "aria-level": 3,
                "aria-selected": position == 2,
                "count": 2,
                "events": ["press"],
                "position": position,
                "role": "TreeItem",
                "style": [{ "d": sized("200px", "40px") }],
            });

            node(id, "ui.tree-item", 2, &props)
        };
        let small = json!({ "events": ["click"], "style": [{ "d": sized("20px", "20px") }] });

        vec![
            node(2, "ui.tree", WINDOW, &tree),
            row(3, 1),
            row(4, 2),
            node(5, "ui.button", 3, &small),
            node(6, "ui.input", 3, &small),
            node(7, "ui.button", WINDOW, &json!({ "events": ["focus"] })),
        ]
    }

    fn keys(window: &mut Harness, keys: &[&'static str]) -> Vec<String> {
        for key in keys {
            window.key(key);
        }

        told(window)
    }

    /// A tree that the mouse gave the keyboard to, which is at none of its keys yet.
    fn pressed(props: Json) -> Harness {
        let mut window = window(files(props));

        window.press(100., 60., MouseButton::Left);
        window.draw();
        told(&mut window);
        window.key("down");
        window.draw();
        told(&mut window);
        window
    }

    #[test]
    fn a_tree_tells_javascript_of_its_keys_and_leaves_the_others() {
        let mut one = pressed(json!({}));

        assert_eq!(
            keys(&mut one, &["down", "enter"]),
            [
                r#"key 2 {"key":"down","shift":false,"text":null}"#,
                r#"key 2 {"key":"enter","shift":false,"text":null}"#,
            ]
        );
        // With nothing to type for and one to select, these are for what is around it.
        assert_eq!(
            keys(&mut one, &["a", "shift-down", ALL, "f2"]),
            ["keyDown 2"; 4]
        );

        let mut many = pressed(json!({ "multiple": true, "typing": true }));

        assert_eq!(
            keys(&mut many, &["a", "shift-down", ALL]),
            [
                r#"key 2 {"key":"text","shift":false,"text":"a"}"#,
                r#"key 2 {"key":"down","shift":true,"text":null}"#,
                r#"key 2 {"key":"all","shift":false,"text":null}"#,
            ]
        );
    }

    #[test]
    fn it_says_whether_the_keyboard_is_in_use_in_it() {
        let mut window = window(files(json!({})));

        window.press(100., 60., MouseButton::Left);
        window.draw();

        let heard = told(&mut window);

        assert!(
            heard.contains(&r#"keyboard 2 {"has":true,"shown":false}"#.to_owned()),
            "{heard:?}"
        );

        window.key("down");
        window.draw();

        let heard = told(&mut window);

        assert!(
            heard.contains(&r#"keyboard 2 {"has":true,"shown":true}"#.to_owned()),
            "{heard:?}"
        );
    }

    #[test]
    fn a_press_is_for_the_row_and_not_for_what_is_pressed_in_it() {
        let mut window = window(files(json!({})));
        let mut press = |x: f32, y: f32| {
            window.press(x, y, MouseButton::Left);
            told(&mut window)
                .into_iter()
                .filter(|told| !told.starts_with("keyboard"))
                .collect::<Vec<_>>()
        };

        assert_eq!(
            press(100., 60.),
            [r#"press 4 {"secondary":false,"shift":false}"#]
        );
        assert_eq!(press(10., 20.), ["click 5"]);
        assert_eq!(press(30., 20.), ["click 6"]);
    }

    #[test]
    fn a_disabled_tree_hears_nothing() {
        let mut window = window(files(json!({ "disabled": true })));

        window.press(100., 60., MouseButton::Left);
        assert_eq!(
            keys(&mut window, &["down"])
                .iter()
                .filter(|told| told.starts_with("key"))
                .count(),
            0
        );
    }

    #[test]
    fn a_screen_reader_hears_where_a_row_is_and_which_the_keys_are_at() {
        let read = spoken(&[crate::module], files(json!({})).concat().into(), 2);
        let rows: Vec<_> = read["nodes"]
            .as_object()
            .unwrap()
            .iter()
            .filter(|(_, node)| node["aria"]["role"] == "TreeItem")
            .collect();
        let (active, row) = rows
            .iter()
            .find(|(_, node)| node["aria"]["position_in_set"] == 1)
            .unwrap();

        assert_eq!(rows.len(), 2, "{read}");
        assert_eq!(row["aria"]["level"], 2, "{read}");
        assert_eq!(row["aria"]["selected"], true, "{read}");
        assert_eq!(row["aria"]["size_of_set"], 2, "{read}");
        assert!(
            row["aria"]["on_action"]
                .as_array()
                .unwrap()
                .contains(&json!("Expand")),
            "{read}"
        );
        assert_eq!(read["active_descendant_focus"], active.as_str(), "{read}");
    }
}
