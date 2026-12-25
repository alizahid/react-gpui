//! What opens the list of a select, which is all of it that is not in `list.rs`.

use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, ClickEvent, InteractiveElement, IntoElement,
        ParentElement, Role, StatefulInteractiveElement, Styled, Window, div,
        prelude::FluentBuilder,
    },
    json,
};

use crate::{
    common::{inert, kept, taken},
    layer::{CONTEXT, Place, Placed},
    list::List,
};

pub fn trigger(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = node.focus(None, window, cx);
    let (open, disabled) = (node.flag("open", cx), node.flag("disabled", cx));
    let list = List::of(node, cx);
    let turn = move |cx: &mut App| node.send("change", json!({ "open": !open }), cx);
    // What a screen reader asks for. The list has its keys by the keyboard being here.
    let ask = {
        let focus = focus.clone();

        move |window: &mut Window, cx: &mut App| {
            window.focus(&focus, cx);
            turn(cx);
        }
    };
    let trigger = div()
        .id(node.id())
        .flex()
        .items_center()
        .role(Role::ComboBox)
        .track_focus(&focus)
        .children(node.contents(window, cx));

    list.watch(node, &focus, window, cx);

    let trigger = list
        .tell(trigger, node, cx)
        // What it is in has keys of its own bound, as a tree does.
        .when(open, |trigger| trigger.key_context(CONTEXT))
        .when(disabled, |trigger| {
            trigger.capture_any_mouse_down(|_, window, _| window.prevent_default())
        })
        .when(!disabled, |trigger| {
            trigger
                .on_key_down({
                    let focus = focus.clone();

                    move |event, window, cx| {
                        // Not the keys of something in it, such as a button that empties it.
                        if focus.is_focused(window) && list.select_key(node, event, window, cx) {
                            cx.stop_propagation();
                        }
                    }
                })
                .on_click(move |event, window, cx| {
                    // Return and Space are done with by now.
                    if matches!(event, ClickEvent::Mouse(_))
                        && !taken(node, event, &focus, window, cx)
                    {
                        turn(cx);
                    }
                })
                // By itself GPUI would press the middle of it, which may be out of sight.
                .on_a11y_action(AccessibleAction::Click, {
                    let ask = ask.clone();

                    move |_, window, cx| ask(window, cx)
                })
                .on_a11y_action(
                    if open {
                        AccessibleAction::Collapse
                    } else {
                        AccessibleAction::Expand
                    },
                    move |_, window, cx| ask(window, cx),
                )
        });

    Placed {
        element: node.view(kept(inert(trigger, disabled)), window, cx),
        place: Place::of(node, cx),
        focus: None,
        hovered: None,
    }
    .into_any_element()
}
