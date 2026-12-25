use gpui_base::Button;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, ParentElement, Window},
};

use crate::common::{kept, pressable};

pub fn button(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let button = Button::new(node.id())
        .disabled(node.flag("disabled", cx))
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        .track_focus(&focus)
        // The host tells JavaScript of the click. With one here Return is the button's, and not
        // also that of a dialog it is in.
        .on_click(|_, _, _| {})
        .children(node.contents(window, cx));

    node.view(kept(pressable(button, node, cx)), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        gpui::MouseButton,
        harness::{Harness, WINDOW, spoken},
        json,
    };

    #[test]
    fn a_button_is_pressed_by_the_mouse_and_the_keyboard_unless_it_is_disabled() {
        let mut window = Harness::with(100., 100., &[crate::module]);
        let props = |disabled: bool| {
            json!({
                "events": ["click"],
                "disabled": disabled,
                "style": [
                    { "d": {
                        "size": { "width": "50px", "height": "50px" },
                        "background": "#ff0000",
                    } },
                    { "s": "hover", "d": { "background": "#0000ff" } },
                    { "s": "disabled", "d": { "background": "#00ff00" } },
                ],
            })
        };

        window.activate();
        window.commit(json!([
            ["create", 2, "ui.button"],
            ["props", 2, props(false)],
            ["append", WINDOW, 2],
        ]));
        window.hover(25., 25.);

        if let Some(color) = window.color(25., 25.) {
            assert_eq!(color, [0, 0, 255]);
        }

        window.press(25., 25., MouseButton::Left);
        window.key("tab");
        window.key("enter");
        window.key("space");

        let heard = window.heard();

        assert_eq!(heard.len(), 3, "{heard:?}");
        assert!(heard.iter().all(|event| event["type"] == "click"));

        window.commit(json!([["props", 2, props(true)]]));

        if let Some(color) = window.color(25., 25.) {
            assert_eq!(color, [0, 255, 0]);
        }

        window.press(25., 25., MouseButton::Left);
        window.key("enter");
        assert!(window.heard().is_empty());
    }

    #[test]
    fn a_button_is_named_by_the_text_in_it() {
        let read = spoken(
            &[crate::module],
            json!([
                ["create", 2, "ui.button"],
                ["props", 2, { "events": ["click"] }],
                ["append", WINDOW, 2],
                ["create", 3, "paragraph"],
                ["props", 3, {}],
                ["append", 2, 3],
                ["create", 4, "raw"],
                ["text", 4, "Save"],
                ["append", 3, 4],
            ]),
            2,
        );
        let focus = read["gpui_focus"].as_str().unwrap();

        assert!(read["nodes"][focus].to_string().contains("Button"));
        assert!(read.to_string().contains("Save"), "{read}");
    }

    #[test]
    fn a_button_is_what_the_app_says_it_is() {
        for (props, role) in [
            (json!({}), "Button"),
            (json!({ "role": "Tab" }), "Tab"),
            (json!({ "role": "Tab", "aria-disabled": true }), "Tab"),
        ] {
            let commit = json!([
                ["create", 2, "ui.button"],
                ["props", 2, props],
                ["append", WINDOW, 2]
            ]);
            let read = spoken(&[crate::module], commit, 2);
            let focus = read["gpui_focus"].as_str().unwrap();

            assert_eq!(read["nodes"][focus]["aria"]["role"], role, "{read}");
        }
    }
}
