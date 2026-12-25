use gpui_base::Link;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, ParentElement, Styled, Window},
};

use crate::common::{Focused, kept, pressable};

pub fn link(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let element = Link::new(node.id())
        .flex()
        .items_center()
        .disabled(node.flag("disabled", cx))
        .tab_index(focus.tab_index)
        .tab_stop(focus.tab_stop)
        // The host tells JavaScript of the click, as it does of a button's.
        .on_activate(|_, _, _| {})
        .children(node.contents(window, cx));
    let element = kept(pressable(element, node, cx));
    let id = node.id();

    node.view(Focused { element, id, focus }, window, cx)
}
