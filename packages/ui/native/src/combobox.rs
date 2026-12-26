//! A field with a list under it, which is in `list.rs`: the box around the two, the text field of
//! `input.rs` with the keys that go through the list, and the button that opens it.

use gpui_base::{
    Button,
    input::{self, InputState},
};
use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, ClickEvent, Empty, InteractiveElement, IntoElement,
        MouseButton, ParentElement, Role, StatefulInteractiveElement, Styled, Window, div,
        prelude::FluentBuilder,
    },
    json,
};

use crate::{
    common::kept,
    input::{field, frame},
    layer::{self, CONTEXT, Place, Placed},
    list::{List, opener},
};

/// What the list is placed at, and is as wide as.
pub fn combobox(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    // Before what is in it, which looks for it.
    let place = Place::of(node, cx);
    let list = List::of(node, cx);
    let element = div()
        .id(node.id())
        .flex()
        .items_center()
        // A press beside the field is one on it, unless something else there has taken it.
        .when(!node.flag("disabled", cx), |element| {
            let clicked = list.clone();

            element
                .on_mouse_down(MouseButton::Left, move |_, window, cx| {
                    if !window.default_prevented()
                        && let Some(field) = &*list.field.borrow()
                    {
                        window.prevent_default();
                        window.focus(field, cx);
                        node.send("change", json!({ "open": true }), cx);
                    }
                })
                // A button beside the field took the keyboard by the press, and may be gone by now.
                .on_click(move |event, window, cx| {
                    if matches!(event, ClickEvent::Mouse(_))
                        && let Some(field) = &*clicked.field.borrow()
                    {
                        window.focus(field, cx);
                    }
                })
        })
        .children(node.contents(window, cx));
    let element = node.view(element, window, cx);

    Placed {
        element,
        place,
        focus: None,
        hovered: None,
    }
    .into_any_element()
}

/// Where the text is typed.
pub fn text(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(around) = opener(node, cx) else {
        return Empty.into_any_element();
    };
    let list = List::of(around, cx);
    let written = field(node, InputState::new, window, cx);
    let frame = frame(node, &written, None, window, cx)
        .items_center()
        .role(Role::EditableComboBox);

    let focus = written.focus(cx);
    let open = around.flag("open", cx);

    list.watch(around, &focus, window, cx);
    list.field.replace(Some(focus));

    let frame = list
        .tell(frame, around, cx)
        .when(open, |frame| frame.key_context(CONTEXT))
        .when(!node.flag("disabled", cx), |frame| {
            frame
                .on_key_down({
                    let (list, written) = (list.clone(), written.clone());

                    move |event, window, cx| {
                        let key = &event.keystroke;

                        if list.key(around, event, window, cx) {
                            cx.stop_propagation();
                        } else if key.key == "backspace"
                            && !key.modifiers.modified()
                            && !event.is_held
                            && written.is_empty(cx)
                        {
                            node.send("backspace", json!({}), cx);
                        }
                    }
                })
                // Before the field, which submits.
                .capture_action({
                    let list = list.clone();

                    move |_: &input::Enter, _, cx| {
                        if list.returned.get() {
                            cx.stop_propagation();
                        } else if list.shows(around, cx) {
                            list.returned.set(true);
                            cx.stop_propagation();

                            if !list.choose(cx) {
                                layer::close(around, cx);
                            }
                        }
                    }
                })
                .capture_key_up(move |_, _, _| list.returned.set(false))
                .on_click(move |event, _, cx| {
                    if matches!(event, ClickEvent::Mouse(_)) {
                        around.send("change", json!({ "open": true }), cx);
                    }
                })
                .on_a11y_action(
                    if open {
                        AccessibleAction::Collapse
                    } else {
                        AccessibleAction::Expand
                    },
                    // The list has its keys by the keyboard being here.
                    move |_, window, cx| {
                        window.focus(&written.focus(cx), cx);
                        around.send("change", json!({ "open": !open }), cx);
                    },
                )
        });

    node.view(frame, window, cx)
}

/// What opens and closes the list by a press. The field has the keys, so Tab does not stop here.
pub fn trigger(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let disabled = node.flag("disabled", cx);
    let turn = move |window: &mut Window, cx: &mut App| {
        let Some(around) = opener(node, cx) else {
            return;
        };
        let field = List::of(around, cx).field.borrow().clone();

        if let Some(field) = field {
            window.focus(&field, cx);
        }

        around.send("change", json!({ "open": !around.flag("open", cx) }), cx);
    };
    let button = Button::new(node.id())
        .disabled(disabled)
        .focusable(false)
        .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        .on_click(move |_, window, cx| turn(window, cx))
        // By itself GPUI would press the middle of it, which may be out of sight.
        .when(!disabled, |button| {
            button.on_a11y_action(AccessibleAction::Click, move |_, window, cx| {
                turn(window, cx)
            })
        })
        .children(node.contents(window, cx));

    node.view(kept(button), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::{KeyDownEvent, KeyUpEvent, Keystroke},
        harness::{Harness, WINDOW},
        json,
    };

    use crate::{
        common::tests::{node, told},
        layer::tests::{focused, left, place, stop, with},
        list::tests::{Made, answers, chose, lit, open, option},
    };

    const CITIES: [&str; 5] = ["Amsterdam", "Berlin", "Bern", "New Bern", "Dublin"];

    /// One with the keyboard in its field, 5, and something to go on to after it.
    fn made(change: impl FnOnce(&mut Made)) -> Harness {
        let mut made = Made::field(3, &CITIES);

        change(&mut made);

        let mut window = answers(vec![], &[made]);

        window.commit(stop(100, WINDOW).into());
        window.key("tab");
        told(&mut window);
        window
    }

    fn typed(window: &mut Harness, letters: &[&'static str]) {
        for letter in letters {
            window.key(letter);
        }
    }

    #[test]
    fn typing_opens_it_and_is_on_the_first_that_has_what_is_typed() {
        let mut window = made(|_| ());

        for (key, wanted) in [
            ("b", "Berlin"),
            ("e", "Berlin"),
            ("r", "Berlin"),
            ("n", "Bern"),
        ] {
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted, "{key}");
        }

        // The other one is there too, and nothing after it.
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "New Bern");
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "New Bern");
        // What has been moved to stays, until something else is typed.
        window.commit(node(20, "ui.list-option", 4, &option("Bernau")).into());
        assert_eq!(lit(&mut window, 3).unwrap(), "New Bern");
        window.key("backspace");
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        assert_eq!(place(&mut window, 4)[3], 80.);
    }

    #[test]
    fn options_that_come_later_have_the_first_of_them_highlighted_while_typing() {
        let mut window = made(|made| {
            made.list["filter"] = json!(false);
            made.options.clear();
        });

        window.key("b");
        assert_eq!(lit(&mut window, 3), None);
        window.commit(node(20, "ui.list-option", 4, &option("Berlin")).into());
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        // One before it is the first now.
        window.commit(json!([
            ["create", 21, "ui.list-option"],
            ["props", 21, option("Bari")],
            ["insert", 4, 21, 20]
        ]));
        assert_eq!(lit(&mut window, 3).unwrap(), "Bari");
        window.key("down");
        window.commit(json!([
            ["create", 22, "ui.list-option"],
            ["props", 22, option("Baku")],
            ["insert", 4, 22, 21]
        ]));
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
    }

    #[test]
    fn return_chooses_while_it_is_open_and_submits_only_when_it_is_not() {
        let mut window = made(|_| ());
        let press = |window: &mut Harness, is_held: bool| {
            window.input(KeyDownEvent {
                keystroke: Keystroke::parse("enter").unwrap(),
                is_held,
                prefer_character_input: false,
            });
        };

        window.key("down");
        window.key("down");
        told(&mut window);
        press(&mut window, false);
        assert_eq!(told(&mut window), [chose(4, "Berlin")]);
        assert!(!open(&mut window, 3));
        // Still held.
        press(&mut window, true);
        assert_eq!(told(&mut window), [""; 0]);
        window.input(KeyUpEvent {
            keystroke: Keystroke::parse("enter").unwrap(),
        });
        window.key("enter");
        assert_eq!(told(&mut window), [r#"submit 5 {"value":""}"#]);

        // Let go somewhere else, as when the app goes on to the next field by what is chosen.
        window.key("down");
        press(&mut window, false);
        window.call("focus", json!({ "id": 100, "focus": true }));
        window.input(KeyUpEvent {
            keystroke: Keystroke::parse("enter").unwrap(),
        });
        left(&mut window, 60., 30.);
        told(&mut window);
        press(&mut window, false);
        assert_eq!(told(&mut window), [chose(4, "Amsterdam")]);
    }

    #[test]
    fn the_arrows_open_it_and_the_keys_of_the_caret_stay_the_fields() {
        for key in ["down", "up", "alt-down"] {
            let mut window = made(|_| ());

            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), "Amsterdam", "{key}");
            window.key("pagedown");
            assert_eq!(lit(&mut window, 3).unwrap(), "Dublin", "{key}");
            window.key("up");
            told(&mut window);

            for key in ["home", "end", "left", "right"] {
                window.key(key);
                assert_eq!(lit(&mut window, 3).unwrap(), "New Bern", "{key}");
            }

            assert_eq!(told(&mut window), [""; 0]);
        }
    }

    #[test]
    fn escape_and_tab_close_it_and_choose_nothing() {
        let mut window = made(|_| ());

        window.key("down");
        told(&mut window);
        window.key("escape");
        assert_eq!(told(&mut window), [r#"change 4 {"open":false}"#]);
        window.key("down");
        told(&mut window);
        window.key("alt-up");
        assert_eq!(told(&mut window), [r#"change 3 {"open":false}"#]);
        window.key("down");
        told(&mut window);
        window.key("tab");

        let heard = told(&mut window);

        assert!(heard.contains(&"focus 100".to_owned()), "{heard:?}");
        assert!(!heard.iter().any(|it| it.starts_with("choose")));
        assert!(!open(&mut window, 3));
    }

    #[test]
    fn a_press_opens_it_and_one_on_an_option_leaves_the_keyboard_in_the_field() {
        let mut window = made(|_| ());

        left(&mut window, 60., 30.);
        assert!(open(&mut window, 3));
        // A press in it is for the caret.
        left(&mut window, 40., 30.);
        assert!(open(&mut window, 3));
        told(&mut window);
        left(&mut window, 60., 70.);
        assert_eq!(told(&mut window), [chose(4, "Berlin")]);
        typed(&mut window, &["n"]);
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        left(&mut window, 200., 180.);
        assert!(!open(&mut window, 3));
    }

    #[test]
    fn the_button_opens_and_closes_it_and_gives_the_field_the_keyboard() {
        let mut window = answers(vec![], &[Made::field(3, &CITIES)]);

        left(&mut window, 110., 30.);
        assert!(open(&mut window, 3));
        assert_eq!(focused(&mut window), ["focus 5"]);
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        left(&mut window, 110., 30.);
        assert!(!open(&mut window, 3));
        assert_eq!(focused(&mut window), [""; 0]);
    }

    #[test]
    fn a_press_beside_the_field_is_one_on_it() {
        let mut window = made(|made| {
            made.opener["style"][0]["d"]["size"]["width"] = json!("200px");
        });

        window.key("tab");
        told(&mut window);
        left(&mut window, 200., 30.);
        assert!(open(&mut window, 3));
        assert_eq!(focused(&mut window), ["focus 5"]);
    }

    #[test]
    fn a_button_beside_the_field_that_goes_by_a_press_leaves_the_field_the_keyboard() {
        for shown in [false, true] {
            let mut window = made(|_| ());

            window.commit(stop(101, 3).into());
            window.commit(json!([["insert", 3, 101, 5]]));

            if shown {
                window.key("down");
            }

            told(&mut window);
            left(&mut window, 25., 30.);
            assert_eq!(focused(&mut window), ["focus 101", "focus 5"]);
            window.commit(json!([["remove", 3, 101]]));
            window.key("b");
            assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        }
    }

    #[test]
    fn where_any_text_will_do_nothing_is_highlighted_until_an_arrow_is_pressed() {
        let mut window = made(|made| made.list["freeText"] = json!(true));

        window.key("b");
        assert!(open(&mut window, 3));
        assert_eq!(lit(&mut window, 3), None);
        told(&mut window);
        // It closes the list first.
        window.key("enter");
        assert_eq!(told(&mut window), [r#"change 3 {"open":false}"#]);
        window.key("enter");
        assert_eq!(told(&mut window), [r#"submit 5 {"value":"b"}"#]);
        window.key("down");
        assert_eq!(lit(&mut window, 3), None);
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Amsterdam");
    }

    #[test]
    fn a_list_with_nothing_to_show_is_not_there() {
        let mut window = made(|_| ());

        window.key("x");
        assert!(open(&mut window, 3));
        told(&mut window);
        window.key("enter");
        assert_eq!(told(&mut window), [r#"submit 5 {"value":"x"}"#]);

        // Unless it has something to say of that.
        let empty = json!({ "style": [{ "d": { "size": { "height": "30px" } } }] });

        window.commit(node(20, "ui.list-empty", 4, &empty).into());
        assert_eq!(place(&mut window, 4)[3], 30.);
        window.key("enter");
        assert_eq!(told(&mut window), [r#"change 3 {"open":false}"#]);
        window.key("backspace");
        window.commit(node(20, "ui.list-empty", 4, &empty).into());
        assert_eq!(place(&mut window, 4)[3], 100.);
    }

    #[test]
    fn a_group_is_there_while_something_in_it_is() {
        let mut window = made(|_| ());
        let group = json!({ "style": [{ "d": {
            "padding": { "top": "10px", "bottom": "0px", "left": "0px", "right": "0px" } } }] });

        window.key("down");
        window.commit(
            [
                node(30, "ui.list-group", 4, &group),
                vec![json!(["append", 30, 14]), json!(["append", 30, 15])],
            ]
            .concat()
            .into(),
        );
        assert_eq!(place(&mut window, 4)[3], 110.);
        // The order is that of what shows.
        window.key("end");
        window.key("pagedown");
        assert_eq!(lit(&mut window, 3).unwrap(), "Bern");
        typed(&mut window, &["b", "e", "r", "l"]);
        assert_eq!(place(&mut window, 4)[3], 30.);
        typed(
            &mut window,
            &["backspace", "backspace", "backspace", "backspace", "d", "u"],
        );
        assert_eq!(place(&mut window, 4)[3], 20.);
    }

    #[test]
    fn backspace_in_an_empty_field_is_told_of_and_not_while_it_is_held() {
        let mut window = made(|_| ());
        let press = |window: &mut Harness, is_held: bool| {
            window.input(KeyDownEvent {
                keystroke: Keystroke::parse("backspace").unwrap(),
                is_held,
                prefer_character_input: false,
            });
        };

        window.key("b");
        told(&mut window);
        press(&mut window, false);
        press(&mut window, true);
        assert_eq!(told(&mut window), [r#"change 5 {"value":""}"#]);
        press(&mut window, false);
        assert_eq!(told(&mut window), ["backspace 5 {}"]);
    }

    #[test]
    fn a_disabled_one_takes_no_press_and_no_key() {
        let mut made = Made::field(3, &CITIES);

        made.opener["disabled"] = json!(true);
        made.opener["style"][0]["d"]["size"]["width"] = json!("200px");

        let mut window = answers(vec![], &[made]);
        let off = |more: Json| with(more, json!({ "anchor": "3", "disabled": true }));

        window.commit(json!([
            ["props", 5, off(json!({ "events": ["focus"], "value": "" }))],
            ["props", 6, off(json!({}))],
        ]));
        window.key("tab");
        window.key("down");

        for x in [60., 110., 200.] {
            left(&mut window, x, 30.);
        }

        assert!(!open(&mut window, 3));
        // Nor has it the keyboard once it is on.
        window.commit(json!([["props", 5, { "anchor": "3", "events": ["focus"], "value": "" }]]));
        assert_eq!(told(&mut window), [""; 0]);
    }
}
