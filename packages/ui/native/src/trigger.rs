use gpui_base::AccordionTrigger;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, InteractiveElement, ParentElement, Styled, Window},
    json,
};

use crate::common::inert;

/// What opens and closes something else: an item of an accordion, or a collapsible.
pub fn trigger(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let disabled = node.flag("disabled", cx);
    let trigger = AccordionTrigger::new(node.id())
        .flex()
        .items_center()
        .open(node.flag("open", cx))
        .disabled(disabled)
        .on_change(move |open, _, _, cx| node.send("change", json!({ "open": open }), cx))
        .children(node.contents(window, cx))
        .track_focus(&focus);

    node.view(inert(trigger, disabled), window, cx)
}
