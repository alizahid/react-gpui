use std::{cell::Cell, rc::Rc};

use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, Empty, InteractiveElement, IntoElement, ParentElement, Role,
        StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder,
    },
};

use crate::layer::{CONTEXT, Layer, Place, Placed, close, closes_first, key};

/// A dialog: in the middle of the window, or at a `side` of it, and in front of all of it.
pub fn modal(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let layer = Layer::of(node, true, true, window, cx);
    let popup = div()
        .id(node.id())
        .flex()
        .flex_col()
        .max_w_full()
        .max_h_full()
        .role(if node.flag("alert", cx) {
            Role::AlertDialog
        } else {
            Role::Dialog
        })
        .a11y_synthetic_children(|tree| tree.parent_node().set_modal())
        .track_focus(&layer.focus)
        // What is behind it is not pressed through it: the backdrop has a handler of its own.
        .occlude()
        .children(node.contents(window, cx));
    let popup = Placed {
        element: node.view(popup, window, cx),
        place: layer.place.clone(),
        focus: None,
        hovered: None,
    };
    let backdrop = node.prop("backdrop", cx);
    let side = node.prop("side", cx);
    let closes = node.flag("closeOnPressOutside", cx);
    let other = node.keep(cx, |_| Rc::new(Cell::new(false)));

    layer.over(move |_, window, cx| {
        let size = window.viewport_size();
        let backdrop = Place::named(&backdrop, cx).map(|place| {
            let backdrop = place.node;
            let element = div()
                .id(backdrop.id())
                .absolute()
                .inset_0()
                .flex()
                .flex_col()
                .children(backdrop.contents(window, cx));

            backdrop.view(element, window, cx)
        });

        div()
            .id((node.id(), "around"))
            .w(size.width)
            .h(size.height)
            .flex()
            // Nothing behind it is under the pointer.
            .occlude()
            // Around the popup, so that the app's own `onKeyDown` on that is asked first.
            .key_context(CONTEXT)
            .on_key_down(move |event, window, cx| key(node, event, window, cx))
            .on_key_up(|_, _, cx| cx.stop_propagation())
            .when(closes, |around| {
                // By the click and not the press, or what is behind would hear the button let go.
                // What the press closes, such as a list, is gone by then.
                let pressed = other.clone();

                around
                    .capture_any_mouse_down(move |_, window, cx| {
                        pressed.set(closes_first(node, window, cx));
                    })
                    .on_click(move |_, _, cx| {
                        // A button may hang over its edge.
                        if !other.get() && !node.pressed_inside(cx) {
                            close(node, cx);
                        }
                    })
            })
            .map(|around| match side.as_str() {
                Some("left") => around,
                Some("right") => around.justify_end(),
                Some("top") => around.flex_col(),
                Some("bottom") => around.flex_col().justify_end(),
                _ => around.items_center().justify_center(),
            })
            .children(backdrop)
            .child(popup)
            .into_any_element()
    })
}

/// What is behind a dialog, which draws it: only that knows how far in front it is.
pub fn backdrop(node: Node, _: &mut Window, cx: &mut App) -> AnyElement {
    Place::of(node, cx);
    // So that its `onLayout` is of what the dialog draws, and not of this.
    node.raise(0, cx);
    Empty.into_any_element()
}

#[cfg(test)]
mod tests {
    use std::slice::from_ref;

    use react_gpui::{
        Json,
        gpui::{MouseDownEvent, MouseUpEvent, ScrollDelta, ScrollEvent, point, px},
        harness::{Harness, WINDOW, at, spoken},
        json,
    };

    use crate::{
        common::tests::{node, told},
        layer::tests::{
            BLUE, GREEN, Opens, RED, answers, boxed, changes, dialog, focused, left, place,
            popover, shows, sized, stop, triggers, turn, with,
        },
    };

    fn wheel(window: &mut Harness, x: f32, y: f32) {
        window.input(ScrollEvent {
            position: at(x, y),
            delta: ScrollDelta::Pixels(point(px(0.), px(-20.))),
            ..Default::default()
        });
    }

    /// Something that hears all there is to hear, over the whole of the window.
    fn listens(id: u32) -> Vec<Json> {
        let events = [
            "click",
            "mouseDown",
            "mouseUp",
            "mouseEnter",
            "mouseLeave",
            "mouseMove",
            "wheel",
            "keyDown",
            "keyUp",
        ];

        node(id, "view", WINDOW, &sized([300., 200.], RED, &events))
    }

    #[test]
    fn nothing_behind_it_is_pressed_or_hovered_or_scrolled_or_hears_a_key() {
        let opens = [dialog(3, 2, [0., 0.])];
        let mut window = answers([vec![listens(2)], triggers(&opens)].concat(), &opens);

        // They are all heard until it opens.
        window.hover(200., 20.);
        wheel(&mut window, 200., 20.);
        left(&mut window, 200., 20.);
        window.key("tab");
        window.key("a");

        let mut before = told(&mut window);

        before.retain(|it| !it.starts_with("focus"));
        assert!(before.len() >= 7, "{before:?}");

        turn(&mut window, 4, true);
        assert_eq!(place(&mut window, 4), [120., 80., 60., 40.]);
        window.draw();
        told(&mut window);

        // Over the popup, and beside it, where the click closes it and is heard by nothing else.
        for (x, y) in [(150., 100.), (20., 180.)] {
            window.hover(x, y);
            wheel(&mut window, x, y);
            window.key("a");
            window.key("enter");
            window.key("space");
            window.key("cmd-k");
            assert_eq!(told(&mut window), [] as [&str; 0]);
            left(&mut window, x, y);
        }

        assert_eq!(told(&mut window)[0], "change 4 {\"open\":false}");
    }

    #[test]
    fn a_press_in_it_is_not_one_on_its_backdrop() {
        let button = boxed([0., 0.], [50., 20.], RED, &["change"]);
        let behind = json!({ "anchor": "behind", "events": ["click", "layout"] });
        let opens = [Opens::new(
            "ui.modal",
            3,
            WINDOW,
            button,
            json!({ "backdrop": "behind" }),
        )
        .holds([node(12, "ui.backdrop", WINDOW, &behind)])];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);

        let laid = window.heard();

        assert_eq!(laid.len(), 1, "{laid:?}");
        assert_eq!([&laid[0]["width"], &laid[0]["height"]], [300., 200.]);
        left(&mut window, 150., 100.);
        assert_eq!(changes(&mut window), [] as [&str; 0]);
        left(&mut window, 20., 180.);
        assert_eq!(
            changes(&mut window),
            ["click 12", "change 4 {\"open\":false}"]
        );
    }

    #[test]
    fn keys_of_the_system_are_left_to_it() {
        let opens = [dialog(3, 2, [0., 0.])];
        let mut window = answers([vec![listens(2)], triggers(&opens)].concat(), &opens);

        turn(&mut window, 4, true);
        told(&mut window);

        // What is behind hears them, which says that nothing in front has taken them.
        for key in ["cmd-`", "alt-f4"] {
            window.key(key);
            assert_eq!(changes(&mut window).len(), 1, "{key}");
        }
    }

    #[test]
    fn a_press_let_go_beside_it_does_not_close_it() {
        let opens = [dialog(3, WINDOW, [0., 0.])];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        window.input(MouseDownEvent {
            position: at(150., 100.),
            click_count: 1,
            ..Default::default()
        });
        window.input(MouseUpEvent {
            position: at(20., 180.),
            click_count: 1,
            ..Default::default()
        });
        assert_eq!(changes(&mut window), [] as [&str; 0]);
    }

    #[test]
    fn it_stays_open_where_it_is_told_to() {
        let button = boxed([0., 0.], [50., 20.], RED, &["change"]);
        let stays = json!({ "closeOnEscape": false, "closeOnPressOutside": false });
        let opens = [Opens::new("ui.modal", 3, WINDOW, button, stays)];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        window.key("escape");
        left(&mut window, 20., 180.);
        assert_eq!(changes(&mut window), [] as [&str; 0]);
    }

    #[test]
    fn tab_goes_round_in_it_and_scrolls_to_what_it_comes_to() {
        let scrolls = json!({ "style": [{ "d": {
            "size": { "width": "60px", "height": "40px" },
            "overflow": { "y": "Scroll" },
        } }] });
        let list = node(20, "view", 4, &scrolls);
        let gap = node(21, "view", 20, &sized([20., 90.], RED, &[]));
        let opens = [dialog(3, WINDOW, [0., 0.]).holds([list, stop(10, 20), gap, stop(11, 20)])];
        let mut window = answers([triggers(&opens), vec![stop(5, WINDOW)]].concat(), &opens);

        left(&mut window, 10., 10.);
        assert_eq!(focused(&mut window), ["focus 3", "focus 10"]);
        shows(&mut window, [([125., 85.], BLUE), ([125., 115.], RED)]);
        window.key("tab");
        assert_eq!(focused(&mut window), ["focus 11"]);
        window.draw();
        shows(&mut window, [([125., 85.], RED), ([125., 115.], BLUE)]);
        window.key("tab");
        assert_eq!(focused(&mut window), ["focus 10"]);
        window.key("shift-tab");
        assert_eq!(focused(&mut window), ["focus 11"]);
    }

    #[test]
    fn one_that_is_too_long_scrolls_in_the_window() {
        for (kind, most) in [("ui.modal", 200.), ("ui.popup", 192.)] {
            let mut style = sized([60., 40.], GREEN, &[])["style"].take();

            style[0]["d"]["overflow"] = json!({ "y": "Scroll" });
            style[0]["d"]["size"] = json!({ "width": "60px" });

            let button = boxed([0., 0.], [50., 20.], RED, &["change"]);
            let gap = node(20, "view", 4, &sized([20., 400.], RED, &[]));
            let opens = [
                Opens::new(kind, 3, WINDOW, button, json!({ "style": style })).holds([
                    stop(10, 4),
                    gap,
                    stop(11, 4),
                ]),
            ];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);

            let [x, y, _, height] = place(&mut window, 4);

            assert_eq!(height, most);
            shows(
                &mut window,
                [([x + 5., y + 5.], BLUE), ([x + 50., y + 5.], GREEN)],
            );
            window.key("tab");
            window.draw();
            shows(
                &mut window,
                [([x + 5., y + 5.], RED), ([x + 5., y + most - 5.], BLUE)],
            );
            assert_eq!(place(&mut window, 4)[3], most);
        }
    }

    #[test]
    fn return_on_a_button_in_it_presses_that_button_and_no_more() {
        let opens = [dialog(3, WINDOW, [0., 0.]).holds([stop(10, 4), stop(11, 4)])];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);

        for key in ["enter", "space"] {
            window.key(key);
            assert_eq!(changes(&mut window), ["click 10"]);
        }

        window.key("tab");
        window.key("enter");
        assert_eq!(changes(&mut window), ["click 11"]);
    }

    #[test]
    fn a_field_in_it_is_typed_in() {
        let input = json!({ "autoFocus": true });
        let input = with(sized([50., 20.], BLUE, &["change", "submit"]), input);
        let opens = [dialog(3, WINDOW, [0., 0.]).holds([node(10, "ui.input", 4, &input)])];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        told(&mut window);

        for key in ["h", "i", "shift-left", "backspace", "space", "enter"] {
            window.key(key);
        }

        assert_eq!(
            told(&mut window),
            [
                "change 10 {\"value\":\"h\"}",
                "change 10 {\"value\":\"hi\"}",
                "change 10 {\"value\":\"h\"}",
                "change 10 {\"value\":\"h \"}",
                "submit 10 {\"value\":\"h \"}",
            ]
        );
    }

    #[test]
    fn the_keyboard_stays_in_it() {
        let opens = [dialog(3, WINDOW, [0., 0.]).holds([stop(10, 4), stop(11, 4)])];
        let mut window = answers([triggers(&opens), vec![stop(5, WINDOW)]].concat(), &opens);

        turn(&mut window, 4, true);
        told(&mut window);

        // With what had it gone, and with the app having given it to something behind.
        window.commit(json!([["remove", 4, 10]]));
        window.draw();
        window.key("tab");
        assert_eq!(focused(&mut window), ["focus 11"]);
        window.call("focus", json!({ "id": 5, "focus": true }));
        window.draw();
        assert_eq!(focused(&mut window).last().unwrap(), "focus 11");
        // And with a press on nothing.
        left(&mut window, 175., 115.);
        window.key("tab");
        assert_eq!(focused(&mut window), ["focus 11"]);
    }

    #[test]
    fn what_opens_from_inside_one_is_in_front_of_it() {
        // A dialog that opens a dialog, that opens a popover, that opens a dialog, with a menu of
        // the app's in the last, and something of the app's that is far over the window.
        let last = dialog(9, 8, [0., 20.]);
        let third = popover(7, 6, [0., 20.]).holds(triggers(from_ref(&last)));
        let second = dialog(5, 4, [0., 20.]).holds(triggers(from_ref(&third)));
        let first = dialog(3, WINDOW, [0., 0.]).holds(triggers(from_ref(&second)));
        let menu = node(
            20,
            "anchored",
            10,
            &json!({ "position": { "x": 130, "y": 90 } }),
        );
        let item = node(21, "view", 20, &sized([10., 10.], BLUE, &["click"]));
        let over = json!({ "deferred": 1000 });
        let over = with(boxed([110., 70.], [100., 100.], RED, &["click"]), over);
        let opens = [first, second, third, last.holds([menu, item])];
        let mut window = answers(
            [triggers(&opens[..1]), vec![node(2, "view", WINDOW, &over)]].concat(),
            &opens,
        );

        shows(&mut window, [([150., 100.], RED)]);
        turn(&mut window, 4, true);
        shows(&mut window, [([150., 85.], GREEN), ([115., 75.], RED)]);
        turn(&mut window, 6, true);
        turn(&mut window, 8, true);
        assert_eq!(place(&mut window, 8), [115., 120., 60., 40.]);
        shows(&mut window, [([170., 150.], GREEN)]);
        turn(&mut window, 10, true);
        shows(&mut window, [([150., 85.], GREEN), ([135., 95.], BLUE)]);

        // The menu is pressed, and then what is behind it, and then what is behind all.
        left(&mut window, 135., 95.);
        assert_eq!(changes(&mut window), ["click 21"]);
        left(&mut window, 170., 110.);
        assert_eq!(changes(&mut window), [] as [&str; 0]);

        // A press beside a dialog closes only what is open in it, if there is something.
        for popup in [10, 8, 6, 4] {
            left(&mut window, 290., 190.);
            assert_eq!(
                changes(&mut window),
                [format!("change {popup} {{\"open\":false}}")]
            );
        }
    }

    #[test]
    fn a_great_many_in_each_other_are_all_shown() {
        let mut opens: Vec<Opens> = Vec::new();

        for at in (0..12).rev() {
            let id = 3 + at * 2;
            let parent = if at == 0 { WINDOW } else { id - 1 };
            let make = if at % 2 == 0 { dialog } else { popover };
            let inner = opens.first().cloned();

            opens.insert(
                0,
                make(id, parent, [0., 20.]).holds(triggers(inner.as_slice())),
            );
        }

        let mut window = answers(triggers(&opens[..1]), &opens);

        for at in 0..12 {
            turn(&mut window, 4 + at * 2, true);
        }
        for at in (0..12).rev() {
            window.key("escape");
            assert_eq!(
                changes(&mut window),
                [format!("change {} {{\"open\":false}}", 4 + at * 2)]
            );
        }
    }

    #[test]
    fn it_can_be_at_a_side_of_the_window_and_have_something_behind_it() {
        for (side, wanted) in [
            ("right", [240., 0., 60., 200.]),
            ("left", [0., 0., 60., 200.]),
            ("top", [0., 0., 300., 40.]),
            ("bottom", [0., 160., 300., 40.]),
        ] {
            // As long as the window where it has no size of its own.
            let across = side == "right" || side == "left";
            let mut popup = json!({ "side": side, "backdrop": "behind", "style": sized([60., 40.], GREEN, &[])["style"] });

            popup["style"][0]["d"]["size"]
                .as_object_mut()
                .unwrap()
                .remove(if across { "height" } else { "width" });

            let button = boxed([0., 0.], [50., 20.], RED, &["change"]);
            let behind = json!({
                "anchor": "behind",
                "events": ["click"],
                "style": [{ "d": { "background": BLUE } }],
            });
            let backdrop = node(12, "ui.backdrop", WINDOW, &behind);
            let opens = [Opens::new("ui.modal", 3, WINDOW, button, popup).holds([backdrop])];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);

            let [x, y, width, height] = place(&mut window, 4);

            assert_eq!([x, y, width, height], wanted, "{side}");
            shows(
                &mut window,
                [
                    ([x + 5., y + 5.], GREEN),
                    ([x + width - 5., y + height - 5.], GREEN),
                    ([150., 100.], BLUE),
                ],
            );
            left(&mut window, 150., 100.);
            told(&mut window);
        }
    }

    #[test]
    fn a_screen_reader_is_told_what_it_is() {
        let said = json!({ "aria-label": "Delete it", "aria-description": "It is gone for good" });

        for (kind, props, role) in [
            ("ui.modal", json!({}), "Dialog"),
            ("ui.modal", json!({ "alert": true }), "AlertDialog"),
            ("ui.popup", json!({ "role": "Dialog" }), "Dialog"),
            (
                "ui.popup",
                json!({ "role": "Tooltip", "hint": true }),
                "Tooltip",
            ),
        ] {
            let trigger = json!({ "open": true, "anchor": "3" });
            let commit = [
                vec![
                    json!(["create", WINDOW, "window"]),
                    json!(["props", WINDOW, {}]),
                    json!(["append", 0, WINDOW]),
                ],
                node(3, "ui.trigger", WINDOW, &trigger),
                node(4, kind, WINDOW, &with(props, said.clone())),
                stop(5, 4),
            ];
            let read = spoken(&[crate::module], commit.concat().into(), 5);
            let nodes = read["nodes"].as_object().unwrap();
            let find = |role: &str| {
                nodes
                    .values()
                    .map(|node| &node["aria"])
                    .find(|aria| aria["role"] == role)
                    .unwrap_or_else(|| panic!("{role} in {read}"))
            };

            assert_eq!(find(role)["label"], "Delete it");
            assert_eq!(find(role)["description"], "It is gone for good");
            assert_eq!(
                nodes
                    .values()
                    .filter(|it| it["aria"]["expanded"] == true)
                    .count(),
                1
            );
        }
    }
}
