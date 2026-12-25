use gpui_base::{Radio, RadioGroup};
use react_gpui::{
    Node,
    gpui::{AnyElement, App, Axis, ParentElement, Styled, Window, prelude::FluentBuilder},
    json,
};

use crate::common::{along, axis, inert, kept, place, pressable, taken};

/// Moves the keyboard between the radios in it, and chooses the one it comes to.
pub fn group(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let axis = axis(node, Axis::Vertical, cx);
    let group = RadioGroup::new(node.id())
        .axis(axis)
        .children(node.contents(window, cx));

    node.view(along(group, axis), window, cx)
}

pub fn radio(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let disabled = node.flag("disabled", cx);
    let radio = Radio::new(node.id())
        .flex()
        .items_center()
        .checked(node.flag("checked", cx))
        .disabled(disabled)
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        .track_focus(&focus)
        // Only a screen reader is told, and to count them takes a while.
        .when(window.is_a11y_active(), |radio| {
            let (at, of) = place(node, "ui.radio", "ui.radio-group", cx);

            radio.set_position(at, of)
        })
        .on_change(move |checked, event, window, cx| {
            if !taken(node, event, &focus, window, cx) {
                node.send("change", json!({ "checked": checked }), cx);
            }
        })
        .children(node.contents(window, cx));

    node.view(
        kept(pressable(inert(radio, disabled), node, cx)),
        window,
        cx,
    )
}

#[cfg(test)]
mod tests {
    use react_gpui::{Json, harness::WINDOW};

    use super::*;
    use crate::common::tests::{node, sized, told, window};

    fn radio(id: u32, more: &Json) -> Vec<Json> {
        let mut props = json!({
            "events": ["change", "focus"],
            "style": [{ "d": sized("20px", "20px") }],
        });

        props
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        node(id, "ui.radio", 2, &props)
    }

    #[test]
    fn the_arrow_keys_choose_the_next_that_is_not_disabled() {
        let mut window = window(vec![
            node(2, "ui.radio-group", WINDOW, &json!({})),
            radio(3, &json!({})),
            radio(4, &json!({ "checked": true })),
            radio(5, &json!({ "disabled": true })),
            radio(6, &json!({})),
        ]);

        // To the one that is chosen.
        window.key("tab");
        assert_eq!(told(&mut window), ["focus 4"]);
        window.key("down");
        assert_eq!(
            told(&mut window),
            [r#"change 6 {"checked":true}"#, "focus 6"]
        );
    }

    #[test]
    fn a_group_is_a_column_unless_it_is_a_row() {
        for (orientation, x, y) in [("vertical", 10., 30.), ("horizontal", 30., 10.)] {
            let mut window = window(vec![
                node(
                    2,
                    "ui.radio-group",
                    WINDOW,
                    &json!({ "orientation": orientation }),
                ),
                radio(3, &json!({})),
                radio(
                    4,
                    &json!({ "style": [{ "d": {
                    "size": { "width": "20px", "height": "20px" }, "background": "#0000ff"
                } }] }),
                ),
            ]);

            assert_eq!(window.color(x, y), Some([0, 0, 255]), "{orientation}");
        }
    }
}
