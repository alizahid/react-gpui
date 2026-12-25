//! What is drawn of a stack of pages, and which of them has the keyboard. Which pages there are,
//! and which is on its way out, is JavaScript's. gpui-base's `NavStack` is not used: it has a list
//! of its own of the pages, moves them by code, and leaves the keyboard to who uses it.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};

use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, Empty, FocusHandle, InteractiveElement, IntoElement, ParentElement, Role,
        StatefulInteractiveElement, Styled, WeakFocusHandle, Window, div, prelude::FluentBuilder,
    },
};

use crate::{common::around, layer::behind};

/// What a stack keeps from frame to frame.
#[derive(Clone)]
struct Stack {
    focus: FocusHandle,
    /// The page that is on top.
    shown: Rc<Cell<Option<Node>>>,
}

/// What had the keyboard in a page when it last did.
#[derive(Clone, Default)]
struct Had(Rc<RefCell<Option<WeakFocusHandle>>>);

fn kept(stack: Node, cx: &mut App) -> Stack {
    stack.keep(cx, |cx| Stack {
        focus: cx.focus_handle(),
        shown: Rc::default(),
    })
}

pub fn stack(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let focus = kept(node, cx).focus;
    let stack = div()
        .id(node.id())
        .relative()
        .size_full()
        .track_focus(&focus)
        .children(node.contents(window, cx))
        // The one is on its way out, and the other not yet where it will be.
        .when(node.flag("changing", cx), |stack| {
            stack.child(div().absolute().inset_0().occlude())
        });

    node.view(stack, window, cx)
}

pub fn page(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let covered = node.flag("covered", cx);
    // Tab goes on to what is in it.
    let focus = node.focus(None, window, cx).tab_stop(false);

    if let Some(stack) = around(node, "ui.nav-stack", cx) {
        let top = !covered && !node.flag("exiting", cx);

        // Before what is in it is made, for a field there with `autoFocus` to have the last word.
        keyboard(node, &kept(stack, cx), &focus, top, window, cx);
    }

    // What it is in and where it is scrolled to is kept by its nodes, and not by what is drawn.
    if covered {
        return Empty.into_any_element();
    }

    let page = div()
        .id(node.id())
        .absolute()
        .top_0()
        .left_0()
        .size_full()
        .flex()
        .flex_col()
        .role(Role::Group)
        .track_focus(&focus)
        .children(node.contents(window, cx));

    node.view(page, window, cx)
}

/// Gives the page on top the keyboard, where it last was in it, once it comes to be on top. It is
/// left to what has it beside the stack, such as a list the pages are chosen from.
fn keyboard(
    node: Node,
    stack: &Stack,
    focus: &FocusHandle,
    top: bool,
    window: &mut Window,
    cx: &mut App,
) {
    let Had(had) = node.keep(cx, |_| Had::default());
    let has = focus.contains_focused(window, cx);

    if has {
        *had.borrow_mut() = window.focused(cx).map(|focused| focused.downgrade());
    }
    // A dialog keeps it until it is gone, one in the page that goes too.
    if !top || behind(node, window, cx) {
        return;
    }

    // The first there is has come to nobody.
    let came = (stack.shown.replace(Some(node))).is_some_and(|shown| shown != node);
    // The window has it when nothing in it does.
    let free = window.focused(cx).is_none() || stack.focus.within_focused(window, cx);

    // Tab goes to a page that is on its way out as well, until it is gone.
    if !has && (came && free || stack.focus.contains_focused(window, cx)) {
        let back = had.borrow().as_ref().and_then(WeakFocusHandle::upgrade);
        let to = back.unwrap_or_else(|| focus.clone());

        window.defer(cx, move |window, cx| window.focus(&to, cx));
    }
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::{MouseButton, ScrollDelta, ScrollEvent, point, px},
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use crate::{
        common::tests::{node, sized, told, window},
        slider::tests::{BLUE, GREEN, RED},
    };

    /// A page of this colour in the stack with two buttons in it, `id` + 1 and `id` + 2.
    fn page(id: u32, color: &str) -> Vec<Json> {
        let button = json!({
            "events": ["click", "focus"],
            "style": [{ "d": sized("50px", "20px") }],
        });

        [
            node(id, "ui.nav-page", 2, &filled(color)),
            node(id + 1, "ui.button", id, &button),
            node(id + 2, "ui.button", id, &button),
        ]
        .concat()
    }

    fn filled(color: &str) -> Json {
        json!({ "events": ["focus"], "style": [{ "d": { "background": color } }] })
    }

    /// Changes the green page.
    fn green(name: &str, value: bool) -> Json {
        let mut props = filled("#00ff00");

        props[name] = json!(value);
        json!(["props", 10, props])
    }

    fn stacked(changing: bool) -> Json {
        json!({
            "changing": changing,
            "style": [{ "d": { "size": { "width": "200px", "height": "100px" } } }],
        })
    }

    /// A green page in a stack, with a button under the stack.
    fn stack() -> Harness {
        let beside = json!({ "events": ["focus"], "style": [{ "d": sized("50px", "50px") }] });
        let mut window = window(vec![
            node(2, "ui.nav-stack", WINDOW, &stacked(false)),
            page(10, "#00ff00"),
            node(3, "ui.button", WINDOW, &beside),
        ]);

        // The first page takes the keyboard from nobody.
        assert_eq!(told(&mut window), [""; 0]);
        window
    }

    #[test]
    fn the_keyboard_goes_to_the_page_that_came_and_back_to_where_it_was() {
        let mut window = stack();

        window.key("tab");
        window.key("tab");
        assert_eq!(told(&mut window), ["focus 11", "focus 12"]);

        window.commit(
            [vec![green("covered", true)], page(20, "#0000ff")]
                .concat()
                .into(),
        );
        window.draw();
        assert_eq!(window.color(100., 50.), BLUE);
        assert_eq!(told(&mut window), ["focus 20"]);
        // The page has it, and not one that Tab stops at. Nor does it stop in what is covered.
        for (key, heard) in [("tab", "focus 21"), ("shift-tab", "focus 3")] {
            window.key(key);
            assert_eq!(told(&mut window), [heard]);
        }
        window.key("tab");
        told(&mut window);

        window.commit(json!([["remove", 2, 20], green("covered", false)]));
        window.draw();
        assert_eq!(window.color(100., 50.), GREEN);
        assert_eq!(told(&mut window), ["focus 12"]);
    }

    #[test]
    fn the_keyboard_is_left_to_what_has_it_beside_the_stack() {
        let mut window = stack();

        window.press(10., 110., MouseButton::Left);
        window.commit(
            [vec![green("covered", true)], page(20, "#0000ff")]
                .concat()
                .into(),
        );
        window.draw();
        assert_eq!(told(&mut window), ["focus 3"]);
    }

    #[test]
    fn a_button_that_wants_the_keyboard_has_it_when_its_page_comes() {
        let mut window = stack();
        let mut next = page(20, "#0000ff");

        next[4][2]["autoFocus"] = json!(true);
        window.key("tab");
        told(&mut window);
        window.commit([vec![green("covered", true)], next].concat().into());
        window.draw();
        assert_eq!(told(&mut window), ["focus 21"]);
    }

    #[test]
    fn a_page_on_its_way_out_takes_no_press_and_no_key() {
        let mut window = stack();

        window.press(10., 10., MouseButton::Left);
        assert_eq!(told(&mut window), ["focus 11", "click 11"]);
        window.commit(
            [
                vec![json!(["props", 2, stacked(true)]), green("exiting", true)],
                page(20, "#0000ff"),
            ]
            .concat()
            .into(),
        );
        window.draw();
        assert_eq!(told(&mut window), ["focus 20"]);
        window.press(10., 10., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);

        // Shift-Tab goes back into it, and the page that came has the keyboard again.
        window.key("shift-tab");
        window.draw();
        assert_eq!(told(&mut window), ["focus 12", "focus 20"]);
    }

    /// Without that the two of them give it to each other for as long as both are there.
    #[test]
    fn a_dialog_in_a_page_on_its_way_out_has_the_keyboard_until_it_is_gone() {
        let mut window = stack();

        window.commit(
            [
                node(15, "ui.modal", 10, &json!({ "takesKeyboard": true })),
                node(16, "ui.button", 15, &json!({ "events": ["focus"] })),
            ]
            .concat()
            .into(),
        );
        window.draw();
        assert_eq!(told(&mut window), ["focus 16"]);
        window.commit(
            [
                vec![json!(["props", 2, stacked(true)]), green("exiting", true)],
                page(20, "#0000ff"),
            ]
            .concat()
            .into(),
        );
        window.draw();
        assert_eq!(told(&mut window), [""; 0]);
        window.commit(json!([["remove", 2, 10], ["props", 2, stacked(false)]]));
        window.draw();
        assert_eq!(told(&mut window), ["focus 20"]);
    }

    #[test]
    fn a_page_that_is_shown_again_is_scrolled_to_where_it_was() {
        let mut window = stack();
        let list = json!({ "style": [{ "d": {
            "overflow": { "y": "Scroll" },
            "size": { "height": "60px" },
        } }] });
        let row = |color| {
            json!({ "style": [{ "d": {
                "background": color,
                "flex_shrink": 0.0,
                "size": { "height": "60px" },
            } }] })
        };

        window.commit(
            [
                node(30, "view", 10, &list),
                node(31, "view", 30, &row("#0000ff")),
                node(32, "view", 30, &row("#ff0000")),
            ]
            .concat()
            .into(),
        );
        assert_eq!(window.color(100., 80.), BLUE);
        window.input(ScrollEvent {
            position: point(px(100.), px(80.)),
            delta: ScrollDelta::Pixels(point(px(0.), px(-60.))),
            ..Default::default()
        });
        assert_eq!(window.color(100., 80.), RED);
        window.commit(json!([green("covered", true)]));
        window.draw();
        assert_eq!(window.color(100., 80.), Some([255, 255, 255]));
        window.commit(json!([green("covered", false)]));
        assert_eq!(window.color(100., 80.), RED);
    }

    #[test]
    fn a_page_is_a_group_to_a_screen_reader() {
        let nodes = [
            node(2, "ui.nav-stack", WINDOW, &json!({})),
            node(3, "ui.nav-page", 2, &json!({ "aria-label": "Orders" })),
        ];
        let read = spoken(&[crate::module], nodes.concat().into(), 3);
        let focus = read["gpui_focus"].as_str().unwrap();
        let aria = &read["nodes"][focus]["aria"];

        assert_eq!(aria["role"], "Group", "{aria}");
        assert_eq!(aria["label"], "Orders", "{aria}");
    }
}
