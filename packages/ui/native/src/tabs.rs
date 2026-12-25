use gpui_base::{Tab, Tabs};
use react_gpui::{
    Node,
    gpui::{AnyElement, App, Axis, ParentElement, Window, prelude::FluentBuilder},
    json,
};

use crate::common::{Focused, along, axis, kept, place, pressable};

/// Moves the keyboard between the tabs in it.
pub fn list(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let axis = axis(node, Axis::Horizontal, cx);
    let list = Tabs::new(node.id())
        .axis(axis)
        .children(node.contents(window, cx));

    node.view(along(list, axis), window, cx)
}

pub fn tab(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let element = Tab::new(node.id())
        .selected(node.flag("selected", cx))
        .disabled(node.flag("disabled", cx))
        // Only a screen reader is told, and to count them takes a while.
        .when(window.is_a11y_active(), |tab| {
            let (at, of) = place(node, "ui.tab", "ui.tab-list", cx);

            tab.set_position(at, of)
        })
        .on_click(move |_, _, cx| node.send("change", json!({ "selected": true }), cx))
        .children(node.contents(window, cx));
    let element = kept(pressable(element, node, cx));
    let id = node.id();

    node.view(Focused { element, id, focus }, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        harness::{Harness, WINDOW, spoken},
    };

    use super::*;
    use crate::common::tests::{node, sized, told, window};

    fn tabs(chosen: u32) -> Vec<Vec<Json>> {
        let tab = |id: u32| {
            let props = json!({
                "events": ["change", "focus"],
                "selected": id == chosen,
                "style": [{ "d": sized("20px", "20px") }],
            });

            // One in a box of its own is still one of them.
            node(id, "ui.tab", if id == 5 { 10 } else { 2 }, &props)
        };

        vec![
            node(2, "ui.tab-list", WINDOW, &json!({})),
            tab(3),
            tab(4),
            node(10, "view", 2, &json!({})),
            tab(5),
            node(6, "ui.button", WINDOW, &json!({ "events": ["focus"] })),
        ]
    }

    fn keys(window: &mut Harness, keys: &[&'static str]) -> Vec<String> {
        for key in keys {
            window.key(key);
        }

        told(window)
    }

    #[test]
    fn tab_comes_to_the_one_selected_and_the_arrows_go_between_them() {
        let mut window = window(tabs(4));

        // Which it stops at is known once they have been drawn.
        window.draw();

        assert_eq!(keys(&mut window, &["tab", "tab"]), ["focus 4", "focus 6"]);
        assert_eq!(keys(&mut window, &["shift-tab"]), ["focus 4"]);
        assert_eq!(
            keys(&mut window, &["right", "right", "end", "home"]),
            ["focus 5", "focus 3", "focus 5", "focus 3"]
        );
        assert_eq!(
            keys(&mut window, &["enter"]),
            [r#"change 3 {"selected":true}"#]
        );
    }

    #[test]
    fn a_screen_reader_hears_which_of_how_many_a_tab_is() {
        let commit = tabs(4).concat().into();
        let read = spoken(&[crate::module], commit, 5);
        let focus = read["gpui_focus"].as_str().unwrap();
        let set = read["nodes"]
            .as_object()
            .unwrap()
            .values()
            .find_map(|node| node["aria"]["size_of_set"].as_u64());

        assert_eq!(read["nodes"][focus]["aria"]["position_in_set"], 2, "{read}");
        assert_eq!(set, Some(3), "{read}");
    }
}
