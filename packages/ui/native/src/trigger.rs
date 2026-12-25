use gpui_base::AccordionTrigger;
use react_gpui::{
    Node,
    gpui::{AnyElement, App, InteractiveElement, IntoElement, ParentElement, Styled, Window},
    json,
};

use crate::{
    common::{inert, kept},
    layer::{Place, Placed},
};

/// What opens and closes something else: an item of an accordion, a collapsible, a popover or a
/// dialog.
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

    let element = node.view(kept(inert(trigger, disabled)), window, cx);

    // Only what floats is placed at it.
    if node.copied(cx) || node.prop("anchor", cx).is_null() {
        return element;
    }

    Placed {
        element,
        place: Place::of(node, cx),
        focus: None,
        hovered: None,
    }
    .into_any_element()
}
