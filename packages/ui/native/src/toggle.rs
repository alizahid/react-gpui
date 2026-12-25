use gpui_base::Toggle;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, ParentElement, Window},
    json,
};

use crate::common::{kept, pressable};

pub fn toggle(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let toggle = Toggle::new(node.id())
        .pressed(node.flag("pressed", cx))
        .disabled(node.flag("disabled", cx))
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        .track_focus(&focus)
        .on_change(move |pressed, _, _, cx| {
            node.send("change", json!({ "pressed": pressed }), cx);
        })
        .children(node.contents(window, cx));

    node.view(kept(pressable(toggle, node, cx)), window, cx)
}
