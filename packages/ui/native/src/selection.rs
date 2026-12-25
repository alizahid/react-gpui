//! Text that can be selected with the mouse. gpui-base keeps one selection for a window, by a layer
//! in its root, and each text says where it is and what of it is selected.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
};

use gpui_base::{
    ElementExt, GlobalState, SelectableText, TextSelection, TextSelectionLayer, input,
};
use react_gpui::{
    Json, Node, Reply, edit,
    gpui::{
        AnyElement, App, ClipboardItem, CursorStyle, Div, InteractiveElement, IntoElement,
        MouseButton, ParentElement, Role, SharedString, StatefulInteractiveElement, Styled,
        StyledText, Window, WindowId, div, prelude::FluentBuilder,
    },
    json,
};

use crate::common::around;

const AREA: &str = "ui.selection-area";

thread_local! {
    /// The area each window's selection is in, or the text if that is in none.
    static HELD: RefCell<HashMap<WindowId, Node>> = RefCell::default();
    /// Whether something is selected in the window that is being built. To find out takes a look at
    /// each text in it.
    static SELECTED: Cell<bool> = const { Cell::new(false) };
}

/// Whether something is selected in the window that is being built.
pub fn any() -> bool {
    SELECTED.get()
}

fn hold(node: Node, window: &Window) {
    HELD.with_borrow_mut(|held| held.insert(window.window_handle().window_id(), node));
}

/// What is selected in a window, as it is copied.
fn selected(window: &mut Window, cx: &mut App) -> String {
    TextSelection::selected_text(window, cx).trim().to_owned()
}

fn copy(window: &mut Window, cx: &mut App) {
    let text = selected(window, cx);

    if !text.is_empty() {
        cx.write_to_clipboard(ClipboardItem::new_string(text));
    }
}

/// What a selection needs of the root of a window. The layer is to hear of a press before all else
/// and after all else, and what is selected is copied wherever the keyboard is, if nothing there
/// has something to copy.
pub fn root(root: Div, window: &mut Window, cx: &mut App) -> Div {
    SELECTED.set(TextSelection::has_selection(window, cx));

    root.child(TextSelectionLayer)
        // Only then, or Copy in the Edit menu would never be greyed out.
        .when(any(), |root| {
            root.on_action(|_: &edit::Copy, window, cx| copy(window, cx))
                .on_action(|_: &input::Copy, window, cx| copy(window, cx))
        })
}

/// What goes in a view that drags the window: a press there leaves what is selected as it is, and
/// begins nothing.
pub fn grip() -> AnyElement {
    div()
        .absolute()
        .inset_0()
        .keep_text_selection("grip")
        .into_any_element()
}

/// An element that is made already. gpui-base puts a wall around what could have children, and gives
/// it none.
struct Made(AnyElement);

impl IntoElement for Made {
    type Element = AnyElement;

    fn into_element(self) -> AnyElement {
        self.0
    }
}

impl ParentElement for Made {
    fn extend(&mut self, _: impl IntoIterator<Item = AnyElement>) {}
}

/// Has a selection that begins in an element stay in it, and any other stay out of it.
fn walled(node: Node, element: AnyElement) -> AnyElement {
    Made(element)
        .contain_text_selection(node.id())
        .into_any_element()
}

/// A text with a selection of its own, unless it is in an area, whose texts are selected together.
pub fn alone<E>(node: Node, text: E, window: &Window, cx: &App) -> AnyElement
where
    E: Styled + StatefulInteractiveElement + IntoElement + 'static,
{
    let area = around(node, AREA, cx);
    let held = area.unwrap_or(node);
    let text = text
        .on_mouse_down(MouseButton::Left, move |_, window, cx| {
            if !GlobalState::is_text_selection_suppressed(cx) {
                hold(held, window);
            }
        })
        .capture_action(move |_: &input::SelectAll, window, _| hold(held, window));
    let text = node.view(text, window, cx);

    if area.is_some() {
        text
    } else {
        walled(node, text)
    }
}

/// What texts are selected together in.
pub fn area(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let area = div()
        .id(node.id())
        .flex()
        .flex_col()
        .on_mouse_down(MouseButton::Left, move |event, window, cx| {
            // What has an `onClick` is a button for all that is known here, unless there is text
            // to select at that place.
            if node.pressed_inside(cx)
                && !TextSelection::is_selectable_at(event.position, window, cx)
            {
                GlobalState::suppress_text_selection(cx);
            }

            // ponytail: one in another hears of the press first, and the outer one has it. Have
            // the press say who had it if an app ever has one in another.
            if !GlobalState::is_text_selection_suppressed(cx) {
                hold(node, window);
            }
        })
        .children(node.contents(window, cx));

    walled(node, node.view(area, window, cx))
}

/// A `<Text>` that can be selected.
pub fn text(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let (text, highlights) = node.text(window, cx);
    let text = SharedString::from(text);
    let shown = div()
        .id(node.id())
        .role(Role::Label)
        .aria_value(text.clone())
        .cursor(CursorStyle::IBeam);

    if node.copied(cx) {
        let shown = shown.child(StyledText::new(text).with_highlights(highlights));

        return node.view(shown, window, cx);
    }

    let mut said = SelectableText::new("text", text)
        .in_paint_order()
        .highlights(highlights);

    if let Some(color) = node.color("selectionColor", cx) {
        said = said.selection_color(color);
    }

    alone(node, shown.child(said), window, cx)
}

/// What a ref of an area does with what is selected in it: `readSelection`, `copySelection` and
/// `clearSelection`. Each is answered with the text that was selected.
pub fn call(method: &str, payload: &Json, reply: Reply, cx: &mut App) {
    let area = Node::find(&payload["id"], cx);
    let window = area.and_then(|area| area.window(cx));
    let act = match method {
        "readSelection" => |_: &mut Window, _: &mut App| {},
        "copySelection" => copy,
        "clearSelection" => TextSelection::clear,
        _ => return reply.send(cx, Err(format!("ui has no {method}"))),
    };

    // The window may be what JavaScript was called by.
    cx.defer(move |cx| {
        let text = window.and_then(|window| {
            window
                .update(cx, |_, window, cx| {
                    let id = window.window_handle().window_id();

                    // The selection may be in another.
                    if HELD.with_borrow(|held| held.get(&id).copied()) != area {
                        return String::new();
                    }

                    let text = selected(window, cx);

                    act(window, cx);
                    text
                })
                .ok()
        });

        reply.send(cx, Ok(json!(text.unwrap_or_default())));
    });
}

#[cfg(test)]
pub mod tests {
    use react_gpui::{
        edit,
        gpui::{MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent},
        harness::{Harness, WINDOW, at},
        json,
    };

    use super::{ClipboardItem, Json, selected};
    use crate::common::tests::{node, told, window};

    /// A node with a text in it, 20 pixels high.
    pub fn text(id: u32, kind: &str, parent: u32, text: &str) -> Vec<Json> {
        let style = json!({ "size": { "width": "200px", "height": "20px" }, "text": { "font_size": "14px", "line_height": "20px" } });
        let raw = id * 100;

        [
            node(id, kind, parent, &json!({ "style": [{ "d": style }] })),
            vec![
                json!(["create", raw, "raw"]),
                json!(["text", raw, text]),
                json!(["append", id, raw]),
            ],
        ]
        .concat()
    }

    pub fn drag(window: &mut Harness, from: (f32, f32), to: (f32, f32)) {
        drag_after(1, window, from, to);
    }

    /// A drag that begins with the last of this many presses.
    fn drag_after(clicks: usize, window: &mut Harness, from: (f32, f32), to: (f32, f32)) {
        window.input(MouseDownEvent {
            button: MouseButton::Left,
            position: at(from.0, from.1),
            click_count: clicks,
            ..Default::default()
        });
        window.input(MouseMoveEvent {
            position: at(to.0, to.1),
            pressed_button: Some(MouseButton::Left),
            ..Default::default()
        });
        window.input(MouseUpEvent {
            button: MouseButton::Left,
            position: at(to.0, to.1),
            click_count: clicks,
            ..Default::default()
        });
    }

    /// What is selected, and what Command+C leaves on the clipboard.
    pub fn both(window: &mut Harness) -> [String; 2] {
        window.update(|_, cx| cx.write_to_clipboard(ClipboardItem::new_string("-".into())));
        window.key(if cfg!(target_os = "macos") {
            "cmd-c"
        } else {
            "ctrl-c"
        });

        window.update(|window, cx| {
            let copied = cx.read_from_clipboard().and_then(|item| item.text());

            [selected(window, cx), copied.unwrap()]
        })
    }

    #[test]
    fn a_drag_selects_a_text_and_it_is_copied() {
        let mut window = window(vec![
            text(2, "ui.selectable-text", WINDOW, "One two"),
            text(3, "ui.selectable-text", WINDOW, "Three"),
        ]);
        let greyed = |window: &mut Harness| {
            window.update(|window, cx| !window.is_action_available(&edit::Copy, cx))
        };

        assert!(greyed(&mut window));
        drag(&mut window, (1., 10.), (199., 10.));
        assert_eq!(both(&mut window), ["One two"; 2]);
        assert!(!greyed(&mut window));

        // It goes no further than the text it began in, and Copy in the menu does the same.
        drag(&mut window, (1., 10.), (199., 35.));
        assert_eq!(both(&mut window)[0], "One two");
        window.update(|window, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string("-".into()));
            window.dispatch_action(Box::new(edit::Copy), cx);
        });
        window.draw();
        assert_eq!(
            window.update(|_, cx| cx.read_from_clipboard().and_then(|item| item.text())),
            Some("One two".to_owned())
        );

        // Twice on a word is that word.
        drag_after(2, &mut window, (5., 10.), (5., 10.));
        assert_eq!(both(&mut window), ["One"; 2]);

        // A press in the other clears it, and one outside of all text too.
        window.press(20., 30., MouseButton::Left);
        assert_eq!(both(&mut window), ["", "-"]);
        drag(&mut window, (1., 30.), (199., 30.));
        assert_eq!(both(&mut window), ["Three"; 2]);
        window.press(250., 150., MouseButton::Left);
        assert_eq!(both(&mut window), ["", "-"]);
        assert!(greyed(&mut window));
    }

    #[test]
    fn select_all_is_all_of_the_document_that_was_pressed() {
        let mut window = window(vec![
            text(2, "ui.markdown", WINDOW, "One *two*"),
            text(3, "ui.markdown", WINDOW, "Three"),
        ]);

        window.press(5., 10., MouseButton::Left);
        window.key(if cfg!(target_os = "macos") {
            "cmd-a"
        } else {
            "ctrl-a"
        });
        assert_eq!(both(&mut window), ["One two"; 2]);

        // As in the Edit menu.
        window.press(5., 30., MouseButton::Left);
        window.update(|window, cx| window.dispatch_action(Box::new(edit::SelectAll), cx));
        window.draw();
        assert_eq!(both(&mut window), ["Three"; 2]);
    }

    #[test]
    fn a_nested_text_keeps_its_style_and_is_selected_with_the_rest() {
        let mut window = window(vec![
            text(2, "ui.selectable-text", WINDOW, "A "),
            text(3, "text", 2, "█████"),
            vec![
                json!(["props", 3, { "style": [{ "d": { "text": { "color": "#00ff00" } } }] }]),
                json!(["text", 200, ""]),
            ],
        ]);

        if window.color(10., 10.).is_some() {
            assert_eq!(window.color(20., 10.), Some([0, 255, 0]));
        }

        drag(&mut window, (1., 10.), (199., 10.));
        assert_eq!(both(&mut window), ["█████"; 2]);
    }

    #[test]
    fn a_selection_goes_across_the_texts_of_an_area_and_stays_in_it() {
        let mut window = window(vec![
            text(2, "ui.selectable-text", WINDOW, "Before"),
            node(3, "ui.selection-area", WINDOW, &json!({})),
            text(4, "ui.selectable-text", 3, "One"),
            text(5, "ui.markdown", 3, "**Two**"),
            text(6, "ui.html", 3, "<b>Three</b>"),
            text(7, "ui.selectable-text", WINDOW, "After"),
        ]);

        drag(&mut window, (1., 30.), (199., 70.));
        assert_eq!(both(&mut window), ["One\nTwo\n\nThree"; 2]);
        drag(&mut window, (1., 30.), (199., 95.));
        assert_eq!(both(&mut window), ["One\nTwo\n\nThree"; 2]);
        // Upwards, from what is after the T.
        drag(&mut window, (9., 70.), (1., 5.));
        assert_eq!(both(&mut window), ["One\nTwo\n\nT"; 2]);
        drag(&mut window, (1., 10.), (199., 70.));
        assert_eq!(both(&mut window), ["Before"; 2]);
    }

    #[test]
    fn a_ref_reads_copies_and_clears_what_is_selected_in_its_area_alone() {
        let mut window = window(vec![
            node(2, "ui.selection-area", WINDOW, &json!({})),
            text(3, "ui.selectable-text", 2, "One"),
            node(4, "ui.selection-area", WINDOW, &json!({})),
            text(5, "ui.selectable-text", 4, "Two"),
            text(6, "ui.markdown", WINDOW, "[Alone](a)"),
            node(7, "ui.button", WINDOW, &json!({})),
            text(8, "ui.selectable-text", 7, "Press"),
        ]);
        let ask = |window: &mut Harness, method: &str, id: u32| {
            window.run(
                "globalThis.__dispatch = (kind, payload) => {
                     if (kind === 'native') globalThis.said = payload;
                 }; ''",
            );
            window.call(
                "native",
                json!({ "id": 1, "module": "ui", "method": method, "payload": { "id": id } }),
            );

            let answer: Json = window.run("said").parse().unwrap();

            answer["value"].as_str().unwrap().to_owned()
        };

        drag(&mut window, (1., 10.), (199., 10.));
        assert_eq!(ask(&mut window, "readSelection", 2), "One");
        assert_eq!(ask(&mut window, "copySelection", 4), "");
        assert_eq!(ask(&mut window, "clearSelection", 4), "");
        assert_eq!(both(&mut window), ["One"; 2]);

        window.update(|_, cx| cx.write_to_clipboard(ClipboardItem::new_string("-".into())));
        assert_eq!(ask(&mut window, "copySelection", 2), "One");
        assert_eq!(
            window.update(|_, cx| cx.read_from_clipboard().and_then(|item| item.text())),
            Some("One".to_owned())
        );
        assert_eq!(ask(&mut window, "clearSelection", 2), "One");
        assert_eq!(ask(&mut window, "readSelection", 2), "");
        assert_eq!(both(&mut window), ["", "-"]);

        // A button whose label is such a text keeps it.
        drag(&mut window, (1., 10.), (199., 10.));
        window.press(5., 70., MouseButton::Left);
        assert_eq!(ask(&mut window, "readSelection", 2), "One");

        // What is selected outside of every area is in none, by the mouse or by the keyboard.
        drag(&mut window, (1., 50.), (199., 50.));
        assert_eq!(both(&mut window), ["Alone"; 2]);
        assert_eq!(ask(&mut window, "readSelection", 2), "");
        window.press(5., 10., MouseButton::Left);
        window.key("tab");
        window.update(|window, cx| window.dispatch_action(Box::new(edit::SelectAll), cx));
        window.draw();
        assert_eq!(both(&mut window), ["Alone"; 2]);
        assert_eq!(ask(&mut window, "readSelection", 2), "");
    }

    #[test]
    fn a_control_neither_begins_a_selection_nor_clears_one() {
        for control in [
            "ui.button",
            "ui.checkbox",
            "ui.toggle",
            "ui.trigger",
            "ui.link",
            "ui.slider",
            "ui.number-input-button",
        ] {
            let mut window = window(vec![
                node(2, "ui.selection-area", WINDOW, &json!({})),
                text(3, "ui.selectable-text", 2, "One"),
                text(4, control, 2, "Press"),
                text(5, "ui.selectable-text", 2, "Two"),
            ]);

            drag(&mut window, (1., 30.), (199., 50.));
            assert_eq!(both(&mut window), ["", "-"], "{control}");
            drag(&mut window, (1., 10.), (199., 10.));
            assert_eq!(both(&mut window), ["One"; 2], "{control}");
            drag(&mut window, (5., 30.), (199., 50.));
            assert_eq!(both(&mut window), ["One"; 2], "{control}");

            // Pressed it is all the same.
            window.commit(json!([["props", 4, { "events": ["mouseDown"] }]]));
            told(&mut window);
            window.press(5., 30., MouseButton::Left);
            assert_eq!(told(&mut window), ["mouseDown 4"], "{control}");
        }
    }

    #[test]
    fn a_view_that_is_pressed_begins_no_selection_but_a_text_in_it_does() {
        let mut window = window(vec![
            node(2, "ui.selection-area", WINDOW, &json!({})),
            text(3, "view", 2, "Press"),
            vec![json!(["props", 3, { "events": ["click"] }])],
            text(4, "ui.selectable-text", 3, "One"),
        ]);

        // The text in the view is not one to select, and is 23 pixels high or so.
        drag(&mut window, (5., 10.), (199., 40.));
        assert_eq!(both(&mut window), ["", "-"]);
        drag(&mut window, (1., 36.), (199., 36.));
        assert_eq!(both(&mut window), ["One"; 2]);
    }

    #[test]
    fn a_press_in_a_text_field_clears_a_selection_and_begins_none() {
        let mut window = window(vec![
            node(2, "ui.selection-area", WINDOW, &json!({})),
            text(3, "ui.selectable-text", 2, "One"),
            text(4, "ui.input", 2, ""),
        ]);

        drag(&mut window, (1., 10.), (199., 10.));
        assert_eq!(both(&mut window), ["One"; 2]);
        drag(&mut window, (5., 30.), (1., 10.));
        assert_eq!(both(&mut window), ["", "-"]);
    }

    #[test]
    fn a_bar_that_drags_the_window_neither_begins_a_selection_nor_clears_one() {
        let style = json!({ "d": { "size": { "width": "200px", "height": "20px" } } });
        let mut window = window(vec![
            node(2, "ui.selection-area", WINDOW, &json!({})),
            text(3, "ui.selectable-text", 2, "One"),
            node(
                4,
                "view",
                2,
                &json!({ "dragWindow": true, "style": [style] }),
            ),
            text(5, "ui.selectable-text", 2, "Two"),
        ]);

        // Of a single press the window of a test would be moved, which it cannot be.
        drag_after(2, &mut window, (1., 30.), (199., 50.));
        assert_eq!(both(&mut window), ["", "-"]);
        drag(&mut window, (1., 10.), (199., 10.));
        drag_after(2, &mut window, (1., 30.), (199., 50.));
        assert_eq!(both(&mut window), ["One"; 2]);
    }
}
