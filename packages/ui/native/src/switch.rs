use gpui_base::Switch;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, ParentElement, Styled, Window},
    json,
};

use crate::common::{kept, pressable, taken};

pub fn switch(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let switch = Switch::new(node.id())
        .flex()
        .items_center()
        .checked(node.flag("checked", cx))
        .disabled(node.flag("disabled", cx))
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        .track_focus(&focus)
        .on_change(move |checked, event, window, cx| {
            if !taken(node, event, &focus, window, cx) {
                node.send("change", json!({ "checked": checked }), cx);
            }
        })
        .children(node.contents(window, cx));

    node.view(kept(pressable(switch, node, cx)), window, cx)
}
