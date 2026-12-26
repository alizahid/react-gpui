//! What more than one of the components is made with.

use std::any::type_name;

use gpui_base::{ElementExt, GlobalState};
use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, App, Axis, ClickEvent, ElementId, FocusHandle, InteractiveElement,
        Interactivity, IntoElement, MouseButton, ParentElement, RenderOnce,
        StatefulInteractiveElement, StyleRefinement, Styled, ViewElement, Window,
        prelude::FluentBuilder,
    },
};

use crate::selection;

/// A control that is off takes a press on it, as gpui-base has a button do, so that what the
/// control is in does not hear one.
pub fn inert<E: InteractiveElement + FluentBuilder>(element: E, disabled: bool) -> E {
    element.when(disabled, |element| {
        element.on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
    })
}

/// A press on a control is its own. It begins no selection in the text around it, and leaves what
/// is selected as it is, for a button that does something with that.
pub fn kept<E>(control: E) -> E
where
    E: InteractiveElement + ParentElement + FluentBuilder,
{
    control
        // Before a text in its label hears of the press.
        .capture_any_mouse_down(|_, _, cx| GlobalState::suppress_text_selection(cx))
        // The window remembers each of these for as long as it is open, so there is one only while
        // there is something to keep.
        .when(selection::any(), |control| {
            control.keep_text_selection("kept")
        })
}

/// A screen reader presses it as Return does, wherever it is and whatever is in the middle of it.
pub fn pressable<E>(control: E, node: Node, cx: &App) -> E
where
    E: StatefulInteractiveElement + FluentBuilder,
{
    let open = |name: &str| node.prop(name, cx).as_bool();
    // On Windows it has this in place of a press for what says whether it is open.
    let turn = open("aria-expanded").or(open("open")).map(|open| {
        if open {
            AccessibleAction::Collapse
        } else {
            AccessibleAction::Expand
        }
    });
    let asks = [Some(AccessibleAction::Click), turn];

    control.when(!node.flag("disabled", cx), |control| {
        asks.into_iter().flatten().fold(control, |control, ask| {
            control.on_a11y_action(ask, move |_, window, cx| node.press(window, cx))
        })
    })
}

/// Whether a press was on something in a control that takes presses itself, such as a link in its
/// label. As in HTML it is not on the control then.
pub fn taken(
    node: Node,
    event: &ClickEvent,
    focus: &FocusHandle,
    window: &mut Window,
    cx: &mut App,
) -> bool {
    let focused = window.context_stack().pop();

    // A document in the label takes the keyboard by the press too, and has no use for it there.
    if focus.contains_focused(window, cx) && focused.is_some_and(|it| it.contains("TextView")) {
        focus.focus(window, cx);
    }

    // A field, or another control, took the keyboard by the press.
    let within = !focus.is_focused(window) && focus.contains_focused(window, cx);

    matches!(event, ClickEvent::Mouse(_)) && (within || node.pressed_inside(cx))
}

/// Whether a field has the keyboard, and so the letters that are typed.
pub fn in_field(window: &Window) -> bool {
    window
        .context_stack()
        .iter()
        .any(|context| context.contains("Input"))
}

/// Which way the things in a node go, by its `orientation`.
pub fn axis(node: Node, default: Axis, cx: &App) -> Axis {
    match node.prop("orientation", cx).as_str() {
        Some("horizontal") => Axis::Horizontal,
        Some("vertical") => Axis::Vertical,
        _ => default,
    }
}

/// Puts what is in an element in a line along an axis.
pub fn along<E: Styled>(element: E, axis: Axis) -> E {
    match axis {
        Axis::Horizontal => element.flex().items_center(),
        Axis::Vertical => element.flex().flex_col(),
    }
}

/// The nearest node of a kind that a node is in.
pub fn around(node: Node, kind: &str, cx: &App) -> Option<Node> {
    let mut around = node.parent(cx)?;

    while !around.is(kind, cx) {
        around = around.parent(cx)?;
    }

    Some(around)
}

/// Whether a node is another, or in it.
pub fn inside(node: Node, other: Node, cx: &App) -> bool {
    node == other || node.parent(cx).is_some_and(|node| inside(node, other, cx))
}

/// The nodes of a kind that are in a group, and in no other in that, in order.
pub fn members(around: Node, kind: &str, group: &str, cx: &App) -> Vec<Node> {
    let mut found = Vec::new();

    for child in around.children(cx) {
        if child.is(kind, cx) {
            found.push(child);
        } else if !child.is(group, cx) {
            found.extend(members(child, kind, group, cx));
        }
    }

    found
}

/// Where a node comes among those of its kind in the group it is in, from one, and how many of
/// them there are.
/// ponytail: it looks through all that is in the group for each, and a hundred of them in rows take
/// 6 ms. Have the group count them once a frame if that is felt with a screen reader.
pub fn place(node: Node, kind: &str, group: &str, cx: &App) -> (usize, usize) {
    let found = around(node, group, cx)
        .map(|around| members(around, kind, group, cx))
        .unwrap_or_default();
    let at = found.iter().position(|&other| other == node);

    at.map_or((1, 1), |at| (at + 1, found.len()))
}

/// A component of gpui-base's that makes what it has the keyboard by itself and takes no other,
/// given the node's in place of it.
pub struct Focused<E: IntoElement + 'static> {
    pub element: E,
    pub id: ElementId,
    pub focus: FocusHandle,
}

impl<E: IntoElement> IntoElement for Focused<E> {
    type Element = ViewElement<Self>;

    fn into_element(self) -> Self::Element {
        ViewElement::new(self)
    }
}

impl<E: IntoElement + Styled> Styled for Focused<E> {
    fn style(&mut self) -> &mut StyleRefinement {
        self.element.style()
    }
}

impl<E: IntoElement + InteractiveElement> InteractiveElement for Focused<E> {
    fn interactivity(&mut self) -> &mut Interactivity {
        self.element.interactivity()
    }
}

impl<E: IntoElement + StatefulInteractiveElement> StatefulInteractiveElement for Focused<E> {}

impl<E: IntoElement> RenderOnce for Focused<E> {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        // The state it keeps its own in, by the name GPUI gives what a component draws, which is
        // here before the component is.
        let kept = window.with_id(type_name::<E>(), |window| {
            window.use_keyed_state(self.id, cx, |_, _| self.focus.clone().tab_stop(false))
        });
        let stop = kept.read(cx).tab_stop;

        // Whether Tab stops at it is up to what it is in, not the node: a copy of a handle is as
        // the handle was last said to be, and what it has is a copy.
        let _ = self.focus.tab_stop(stop);

        self.element
    }
}

#[cfg(test)]
pub mod tests {
    use react_gpui::{
        Json, Node,
        gpui::MouseButton,
        harness::{Harness, WINDOW, spoken},
        json,
    };

    /// The commands that put a node with these props in another.
    pub fn node(id: u32, kind: &str, parent: u32, props: &Json) -> Vec<Json> {
        vec![
            json!(["create", id, kind]),
            json!(["props", id, props]),
            json!(["append", parent, id]),
        ]
    }

    /// A box of this size, red.
    pub fn sized(width: &str, height: &str) -> Json {
        json!({ "size": { "width": width, "height": height }, "background": "#ff0000" })
    }

    pub fn window(nodes: Vec<Vec<Json>>) -> Harness {
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.activate();
        window.commit(Json::Array(nodes.concat()));
        window
    }

    #[test]
    fn a_press_on_a_document_in_a_label_is_on_the_control_but_for_its_links() {
        for (control, sent) in [
            ("ui.checkbox", r#"change 2 {"checked":true}"#),
            ("ui.switch", r#"change 2 {"checked":true}"#),
            ("ui.radio", r#"change 2 {"checked":true}"#),
            ("ui.toggle", r#"change 2 {"pressed":true}"#),
        ] {
            let mut window = window(vec![
                node(2, control, WINDOW, &json!({ "events": ["change"] })),
                node(3, "ui.markdown", 2, &json!({ "events": ["linkClick"] })),
                vec![
                    json!(["create", 300, "raw"]),
                    json!(["text", 300, "███ [████████████](a)"]),
                    json!(["append", 3, 300]),
                ],
            ]);

            window.press(5., 10., MouseButton::Left);
            assert_eq!(told(&mut window), [sent], "{control}");
            window.press(90., 10., MouseButton::Left);
            assert_eq!(
                told(&mut window),
                [r#"linkClick 3 {"href":"a"}"#],
                "{control}"
            );
        }
    }

    /// What was heard, in short: `change 2 {"checked":true}`.
    pub fn told(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .map(|event| {
                let kind = event["type"].as_str().unwrap();

                match &event["sent"] {
                    Json::Null => format!("{kind} {}", event["id"]),
                    sent => format!("{kind} {} {sent}", event["id"]),
                }
            })
            .collect()
    }

    /// Each control that is pressed: what it is, what it is in, what it tells of a press, and what
    /// it is to a screen reader.
    const PRESSED: [(&str, &str, &str, &str); 7] = [
        ("ui.checkbox", "view", r#" {"checked":true}"#, "CheckBox"),
        ("ui.switch", "view", r#" {"checked":true}"#, "Switch"),
        ("ui.toggle", "view", r#" {"pressed":true}"#, "Button"),
        ("ui.trigger", "view", r#" {"open":true}"#, "Button"),
        (
            "ui.radio",
            "ui.radio-group",
            r#" {"checked":true}"#,
            "RadioButton",
        ),
        ("ui.tab", "ui.tab-list", r#" {"selected":true}"#, "Tab"),
        ("ui.link", "view", "", "Link"),
    ];

    #[test]
    fn a_press_and_a_key_change_a_control_and_a_disabled_one_takes_both() {
        for (kind, group, sent, _) in PRESSED {
            let props = |disabled: bool| {
                json!({
                    "disabled": disabled,
                    "events": ["change", "click"],
                    "style": [{ "d": sized("50px", "50px") }],
                })
            };
            let around = json!({
                "events": ["click", "mouseDown"],
                "style": [{ "d": sized("100px", "100px") }],
            });
            let mut window = window(vec![
                node(2, group, WINDOW, &around),
                node(3, kind, 2, &props(false)),
            ]);
            let mut wanted = vec!["click 3".to_owned()];

            if !sent.is_empty() {
                wanted.push(format!("change 3{sent}"));
            }

            let hears = |window: &mut Harness, what: &str| {
                let heard = told(window);

                assert!(
                    wanted.iter().all(|wanted| heard.contains(wanted)),
                    "{kind} {what} {heard:?}"
                );
            };

            window.press(25., 25., MouseButton::Left);
            hears(&mut window, "press");

            for key in ["space", "enter"] {
                window.key(key);
                hears(&mut window, key);
            }

            window.commit(json!([["props", 3, props(true)]]));
            window.press(25., 25., MouseButton::Left);
            window.key("enter");
            assert_eq!(told(&mut window), [""; 0], "{kind}");
        }
    }

    #[test]
    fn one_that_is_off_for_a_while_keeps_its_place() {
        let controls = PRESSED[..6].iter().map(|&(kind, group, ..)| (kind, group));

        for (kind, group) in controls.chain([
            ("ui.button", "view"),
            ("ui.input", "view"),
            ("ui.textarea", "view"),
            ("ui.number-input-field", "view"),
            ("ui.otp-input", "view"),
            ("ui.time-field", "view"),
            ("ui.select-trigger", "view"),
            ("ui.slider-thumb", "ui.slider"),
        ]) {
            let props = |off: bool| json!({ "disabled": off, "events": ["focus"] });
            let off = |off: bool| json!([["props", 3, props(off)], ["props", 4, props(off)]]);
            let mut window = window(vec![
                node(2, "ui.button", WINDOW, &props(false)),
                node(3, group, WINDOW, &props(false)),
                node(4, kind, 3, &props(false)),
                node(5, "ui.button", WINDOW, &props(false)),
            ]);

            for (key, next) in [("tab", "focus 5"), ("shift-tab", "focus 2")] {
                window.call("focus", json!({ "id": 4, "focus": true }));
                window.commit(off(true));
                told(&mut window);
                window.commit(off(false));
                assert_eq!(told(&mut window), ["focus 4"], "{kind}");
                window.commit(off(true));
                window.key(key);
                assert_eq!(told(&mut window), [next], "{kind} {key}");
                window.commit(off(false));
            }
        }
    }

    #[test]
    fn a_press_on_a_link_in_a_control_is_not_on_the_control() {
        for (kind, group, sent, _) in [PRESSED[0], PRESSED[1], PRESSED[4]] {
            // One is known by its `onClick`, as a link in a text is, and one by the keyboard.
            for (inside, event) in [("view", "click"), ("ui.toggle", "change")] {
                let props = |event: &str, size: &str| json!({ "events": [event], "style": [{ "d": sized(size, size) }] });
                let mut window = window(vec![
                    node(2, group, WINDOW, &json!({})),
                    node(3, kind, 2, &props("change", "50px")),
                    node(4, inside, 3, &props(event, "50%")),
                ]);

                window.press(10., 25., MouseButton::Left);

                let heard = told(&mut window);

                assert_eq!(heard.len(), 1, "{kind} {heard:?}");
                assert!(heard[0].starts_with(&format!("{event} 4")), "{heard:?}");
                window.press(40., 25., MouseButton::Left);
                assert_eq!(told(&mut window), [format!("change 3{sent}")], "{kind}");
                // One that its own app takes away as it is pressed.
                window.run(
                    "globalThis.__dispatch = (kind, payload) => {
                         if (kind !== 'event') return;
                         heard.push(JSON.parse(payload));
                         __host('commit', '[[\"remove\", 3, 4]]');
                     }; ''",
                );
                window.press(10., 25., MouseButton::Left);
                assert_eq!(told(&mut window).len(), 1, "{kind}");
            }
        }
    }

    #[test]
    fn a_control_is_what_it_is_to_a_screen_reader() {
        for (kind, group, _, role) in PRESSED {
            let commit = [
                node(2, group, WINDOW, &json!({})),
                node(3, kind, 2, &json!({ "aria-label": "It" })),
            ];
            let read = spoken(&[crate::module], commit.concat().into(), 3);
            let focus = read["gpui_focus"].as_str().unwrap();
            let aria = &read["nodes"][focus]["aria"];

            assert_eq!(aria["role"], role, "{kind} {aria}");
            assert_eq!(aria["label"], "It", "{kind} {aria}");
        }
    }

    #[test]
    fn a_screen_reader_presses_a_control_and_not_what_is_in_the_middle_of_it() {
        for (kind, group, sent, _) in PRESSED {
            let props = |event: &str| json!({ "events": [event], "style": [{ "d": sized("50px", "50px") }] });
            let event = if sent.is_empty() { "click" } else { "change" };
            let mut window = window(vec![
                node(2, group, WINDOW, &json!({})),
                node(3, kind, 2, &props(event)),
                node(4, "view", 3, &props("click")),
            ]);

            window.update(|window, cx| Node::find(&json!(3), cx).unwrap().press(window, cx));

            let heard = told(&mut window);

            assert_eq!(heard.len(), 1, "{kind} {heard:?}");
            assert!(
                heard[0].starts_with(&format!("{event} 3{sent}")),
                "{heard:?}"
            );
        }
    }
}
