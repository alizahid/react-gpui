use gpui_base::{Checkbox, CheckboxState};
use react_gpui::{
    Node,
    gpui::{AnyElement, App, ParentElement, Styled, Window},
    json,
};

use crate::common::{inert, kept, pressable, taken};

pub fn checkbox(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let disabled = node.flag("disabled", cx);
    let state = if node.flag("indeterminate", cx) {
        CheckboxState::Indeterminate
    } else if node.flag("checked", cx) {
        CheckboxState::Checked
    } else {
        CheckboxState::Unchecked
    };
    let checkbox = Checkbox::new(node.id())
        .flex()
        .items_center()
        .state(state)
        .disabled(disabled)
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        .track_focus(&focus)
        .on_change(move |state, event, window, cx| {
            let checked = state == CheckboxState::Checked;

            if !taken(node, event, &focus, window, cx) {
                node.send("change", json!({ "checked": checked }), cx);
            }
        })
        .children(node.contents(window, cx));

    node.view(
        kept(pressable(inert(checkbox, disabled), node, cx)),
        window,
        cx,
    )
}

#[cfg(test)]
mod tests {
    use react_gpui::harness::{WINDOW, spoken};

    use super::*;
    use crate::common::tests::{node, told, window};

    #[test]
    fn one_that_is_neither_is_turned_on() {
        for (props, now, next) in [
            (json!({}), "False", true),
            (json!({ "checked": true }), "True", false),
            (json!({ "indeterminate": true }), "Mixed", true),
        ] {
            let read = spoken(
                &[crate::module],
                node(2, "ui.checkbox", WINDOW, &props).into(),
                2,
            );
            let focus = read["gpui_focus"].as_str().unwrap();

            assert_eq!(read["nodes"][focus]["aria"]["toggled"], now, "{read}");

            let mut props = props;

            props["events"] = json!(["change"]);

            let mut window = window(vec![node(2, "ui.checkbox", WINDOW, &props)]);

            window.key("tab");
            window.key("space");
            assert_eq!(
                told(&mut window),
                [format!(r#"change 2 {{"checked":{next}}}"#)]
            );
        }
    }
}
