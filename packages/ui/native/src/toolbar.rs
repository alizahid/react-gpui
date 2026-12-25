use gpui_base::Toolbar;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, Axis, InteractiveElement, ParentElement, Window},
};

use crate::{
    common::{along, around, axis},
    layer::focused_in,
};

/// Moves the keyboard between the controls in it.
pub fn toolbar(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let way = |node| axis(node, Axis::Horizontal, cx);
    let axis = way(node);
    // One in another, as a group of toggles is in a toolbar, leaves that the keys. Or they would go
    // round the toggles, and never on to what is after them.
    let within = around(node, "ui.toolbar", cx).is_some_and(|outer| way(outer) == axis);
    // It would take an arrow key with others held too, which is a shortcut of the app's.
    let held = window.modifiers().modified();
    let toolbar = Toolbar::new(node.id())
        .axis(axis)
        // Nor are they its keys in a popover of one of its buttons.
        .disabled(within || held || focused_in(node, window, cx))
        .on_modifiers_changed(|_, window, _| window.refresh())
        .children(node.contents(window, cx));

    node.view(along(toolbar, axis), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        gpui::{Capslock, Modifiers, ModifiersChangedEvent},
        harness::WINDOW,
        json,
    };

    use crate::common::tests::{node, sized, told, window};

    #[test]
    fn the_arrow_keys_go_on_past_toggles_that_are_a_toolbar_of_their_own() {
        for orientation in ["horizontal", "vertical"] {
            let control = |id: u32, parent: u32| {
                node(id, "ui.toggle", parent, &json!({ "events": ["focus"] }))
            };
            let bar = json!({ "orientation": orientation });
            let mut window = window(vec![
                node(2, "ui.toolbar", WINDOW, &bar),
                control(3, 2),
                node(4, "ui.toolbar", 2, &bar),
                control(5, 4),
                control(6, 4),
                control(7, 2),
            ]);
            let next = if orientation == "vertical" {
                "down"
            } else {
                "right"
            };

            for key in ["tab", next, next, next, next] {
                window.key(key);
            }

            assert_eq!(
                told(&mut window),
                ["focus 3", "focus 5", "focus 6", "focus 7", "focus 3"],
                "{orientation}"
            );
        }
    }

    #[test]
    fn a_shortcut_with_an_arrow_key_in_it_is_the_apps() {
        for (keys, modifiers) in [
            ("cmd-right", Modifiers::command()),
            ("shift-right", Modifiers::shift()),
        ] {
            let control = |id: u32| node(id, "ui.button", 3, &json!({ "events": ["focus"] }));
            let mut window = window(vec![
                node(2, "view", WINDOW, &json!({ "events": ["keyDown"] })),
                node(3, "ui.toolbar", 2, &json!({})),
                control(4),
                control(5),
            ]);

            window.key("tab");
            told(&mut window);

            // The one key goes down before the other, as on a keyboard.
            window.input(ModifiersChangedEvent {
                modifiers,
                capslock: Capslock::default(),
            });
            window.key(keys);
            assert_eq!(told(&mut window), ["keyDown 2"], "{keys}");

            window.input(ModifiersChangedEvent {
                modifiers: Modifiers::default(),
                capslock: Capslock::default(),
            });
            window.key("right");
            assert_eq!(told(&mut window), ["focus 5"], "{keys}");
        }
    }

    #[test]
    fn one_that_goes_the_other_way_has_its_own_arrow_keys() {
        let control =
            |id: u32, parent: u32| node(id, "ui.toggle", parent, &json!({ "events": ["focus"] }));
        let mut window = window(vec![
            node(
                2,
                "ui.toolbar",
                WINDOW,
                &json!({ "orientation": "vertical" }),
            ),
            control(3, 2),
            node(4, "ui.toolbar", 2, &json!({})),
            control(5, 4),
            control(6, 4),
            control(7, 2),
        ]);

        for key in ["tab", "down", "right", "right", "up"] {
            window.key(key);
        }

        assert_eq!(
            told(&mut window),
            ["focus 3", "focus 5", "focus 6", "focus 5", "focus 3"]
        );
    }

    #[test]
    fn the_arrow_keys_go_from_one_control_to_the_next() {
        for (orientation, next, back) in
            [("horizontal", "right", "left"), ("vertical", "down", "up")]
        {
            let control = |id: u32, kind: &str, parent: u32| {
                let props =
                    json!({ "events": ["focus"], "style": [{ "d": sized("20px", "20px") }] });

                node(id, kind, parent, &props)
            };
            let mut window = window(vec![
                node(
                    2,
                    "ui.toolbar",
                    WINDOW,
                    &json!({ "orientation": orientation }),
                ),
                control(3, "ui.button", 2),
                node(4, "view", 2, &json!({})),
                control(5, "ui.toggle", 4),
                control(6, "ui.link", 2),
            ]);

            for key in ["tab", next, next, next, back] {
                window.key(key);
            }

            assert_eq!(
                told(&mut window),
                ["focus 3", "focus 5", "focus 6", "focus 3", "focus 6"],
                "{orientation}"
            );
        }
    }

    #[test]
    fn an_arrow_key_at_the_end_of_a_field_goes_on_the_way_it_points() {
        for (key, wanted) in [("right", "focus 5"), ("left", "focus 3")] {
            let button = json!({ "events": ["focus"] });
            let mut window = window(vec![
                node(2, "ui.toolbar", WINDOW, &json!({})),
                node(3, "ui.button", 2, &button),
                node(4, "ui.input", 2, &json!({})),
                node(5, "ui.button", 2, &button),
            ]);

            window.key("tab");
            window.key("tab");
            told(&mut window);
            window.key(key);
            assert_eq!(told(&mut window), [wanted], "{key}");
        }
    }
}
