use gpui_base::{Align, Placement, Positioner};
use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, Bounds, Div, Empty, InteractiveElement, IntoElement, ParentElement,
        Pixels, Stateful, Styled, Window, div, prelude::FluentBuilder, px,
    },
};

use crate::{
    hover,
    layer::{CONTEXT, Layer, Place, Placed, key, pressed_outside},
};

/// How near a popup comes to the edge of the window.
pub const MARGIN: f32 = 4.;

/// What floats at a side of the thing with its `anchor`, or of the box it is in without one: a
/// popover, a tooltip.
pub fn popup(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    float(node, |popup| popup, |around, _, _| around, window, cx)
}

/// The same with more on it, for the list of a select. `more` is given it before the app's own
/// style is on it. `around` is given what is around that, and where the thing is that it is
/// placed at.
pub fn float(
    node: Node,
    more: impl FnOnce(Stateful<Div>) -> Stateful<Div>,
    around: impl FnOnce(Div, Bounds<Pixels>, &mut Window) -> Div + 'static,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    // What floats over a view is not the view.
    if node.copied(cx) {
        return Empty.into_any_element();
    }

    let takes = node.flag("takesKeyboard", cx);
    let layer = Layer::of(node, false, takes, window, cx);
    let room = window.viewport_size().map(|size| size - px(MARGIN * 2.));
    let popup = div()
        .id(node.id())
        .flex()
        .flex_col()
        .max_w(room.width)
        .max_h(room.height)
        .when(takes, |popup| popup.track_focus(&layer.focus))
        .when(node.flag("closeOnPressOutside", cx), |popup| {
            popup.on_mouse_down_out(move |event, window, cx| {
                pressed_outside(node, event, window, cx);
            })
        })
        .children(node.contents(window, cx));
    let hint = node.flag("hint", cx);
    let popup = Placed {
        element: node.view(more(popup), window, cx),
        place: layer.place.clone(),
        focus: (!takes).then(|| layer.focus.clone()),
        hovered: (!hint).then(|| hover::card(node)),
    };
    let anchor = node.prop("anchor", cx);
    let side = match node.prop("side", cx).as_str() {
        Some("top") => Placement::Top,
        Some("right") => Placement::Right,
        Some("left") => Placement::Left,
        _ => Placement::Bottom,
    };
    let align = match node.prop("align", cx).as_str() {
        Some("start") => Align::Start,
        Some("end") => Align::End,
        _ => Align::Center,
    };
    let offset = node.prop("offset", cx).as_f64().unwrap_or(0.) as f32;

    layer.over(move |at, window, cx| {
        // By now whatever it is placed at is where it is in this frame.
        let at = Place::named(&anchor, cx).map_or(at, |place| place.bounds.get());

        Positioner::side(at)
            .placement(side)
            .align(align)
            .offset(px(offset))
            .margin(px(MARGIN))
            // The pointer goes through a tooltip, to what may have it open.
            .when(!hint, Positioner::occlude)
            .child(
                // Around it, so that the app's own `onKeyDown` on the popup is asked first.
                around(div(), at, window)
                    .key_context(CONTEXT)
                    .on_key_down(move |event, window, cx| key(node, event, window, cx))
                    .child(popup),
            )
            .into_any_element()
    })
}

#[cfg(test)]
mod tests {
    use std::slice::from_ref;

    use react_gpui::{
        gpui::{px, size},
        harness::WINDOW,
        json,
    };

    use crate::{
        common::tests::{node, told, window},
        layer::tests::{
            BLUE, GREEN, Opens, RED, answers, boxed, changes, focused, left, place, popover, shows,
            sized, stop, triggers, turn, with,
        },
    };

    #[test]
    fn it_is_at_a_side_of_its_trigger_and_stays_in_the_window() {
        for (at, props, wanted) in [
            // At each side, with room for it.
            ([100., 80.], json!({}), [95., 100.]),
            (
                [100., 80.],
                json!({ "side": "top", "align": "start", "offset": 8 }),
                [100., 32.],
            ),
            (
                [100., 80.],
                json!({ "side": "right", "align": "end" }),
                [150., 60.],
            ),
            ([100., 80.], json!({ "side": "left" }), [40., 70.]),
            // At the other for want of it.
            ([100., 170.], json!({ "offset": 5 }), [95., 125.]),
            ([100., 10.], json!({ "side": "top" }), [95., 30.]),
            ([20., 80.], json!({ "side": "left" }), [70., 70.]),
            ([240., 80.], json!({ "side": "right" }), [180., 70.]),
            // Along the side, back into the window.
            ([0., 80.], json!({}), [4., 100.]),
            ([250., 80.], json!({}), [236., 100.]),
        ] {
            let button = boxed(at, [50., 20.], RED, &[]);
            let opens = [Opens::new("ui.popup", 3, WINDOW, button, props.clone())];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);

            let [x, y, width, height] = place(&mut window, 4);

            assert_eq!(
                [x, y, width, height],
                [wanted[0], wanted[1], 60., 40.],
                "{props}"
            );
            shows(
                &mut window,
                [([x + 1., y + 1.], GREEN), ([x + 59., y + 39.], GREEN)],
            );
        }
    }

    #[test]
    fn with_no_trigger_it_is_beside_what_it_is_in() {
        let around = node(2, "view", WINDOW, &sized([80., 50.], RED, &[]));
        let popup = with(sized([60., 40.], GREEN, &[]), json!({ "anchor": "none" }));
        let mut window = window(vec![around, node(4, "ui.popup", 2, &popup)]);

        assert_eq!(place(&mut window, 4), [10., 50., 60., 40.]);
    }

    #[test]
    fn it_follows_its_trigger() {
        let mut button = boxed([0., 20.], [50., 20.], RED, &[]);

        button["style"][0]["d"]["inset"] = json!({ "right": "100px", "top": "20px" });

        let opens = [Opens::new("ui.popup", 3, WINDOW, button.clone(), json!({}))];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        assert_eq!(place(&mut window, 4), [145., 40., 60., 40.]);

        button["style"][0]["d"]["inset"]["top"] = json!("50px");
        button["anchor"] = json!("3");
        window.commit(json!([["props", 3, button]]));
        assert_eq!(place(&mut window, 4), [145., 70., 60., 40.]);

        let handle = window.update(|window, _| {
            window.resize(size(px(250.), px(200.)));
            window.window_handle()
        });

        // Only this has the window look at its size here.
        window.cx.simulate_window_scale_factor_change(handle, 1.);
        assert_eq!(place(&mut window, 4), [95., 70., 60., 40.]);
    }

    #[test]
    fn what_is_too_big_for_the_window_is_as_big_as_the_window() {
        let button = boxed([100., 80.], [50., 20.], RED, &[]);
        let tall = json!({ "style": sized([60., 400.], GREEN, &[])["style"] });
        let opens = [Opens::new("ui.popup", 3, WINDOW, button, tall)];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        assert_eq!(place(&mut window, 4)[1..], [4., 60., 192.]);
    }

    #[test]
    fn a_press_on_its_trigger_closes_it_and_does_not_open_it_again() {
        let opens = [popover(3, WINDOW, [100., 20.])];
        let mut window = answers(triggers(&opens), &opens);

        for open in [true, false, true, false] {
            left(&mut window, 110., 30.);
            assert_eq!(
                changes(&mut window),
                [format!("change 3 {{\"open\":{open}}}")]
            );
        }
    }

    #[test]
    fn a_press_in_what_was_opened_from_inside_it_is_not_outside_it() {
        // The second is in the first, and hangs out of it.
        let inner = popover(5, 4, [0., 20.]).holds([stop(12, 6)]);
        let outer = popover(3, WINDOW, [100., 20.]).holds(triggers(from_ref(&inner)));
        let opens = [outer, inner];
        let mut window = answers(triggers(&opens[..1]), &opens);

        turn(&mut window, 4, true);
        turn(&mut window, 6, true);
        assert_eq!(place(&mut window, 4), [95., 40., 60., 40.]);
        assert_eq!(place(&mut window, 6), [90., 80., 60., 40.]);

        left(&mut window, 95., 85.);
        assert_eq!(changes(&mut window), ["click 12"]);
        // This is outside of the one and in the other.
        left(&mut window, 100., 45.);
        assert_eq!(changes(&mut window), ["change 6 {\"open\":false}"]);
        turn(&mut window, 6, true);
        // And this is outside of both. The second goes with the first.
        left(&mut window, 290., 190.);
        assert_eq!(changes(&mut window), ["change 4 {\"open\":false}"]);
    }

    #[test]
    fn a_press_in_a_menu_of_the_apps_that_is_in_it_is_not_outside_it() {
        let menu = with(
            sized([40., 80.], RED, &[]),
            json!({ "position": { "x": 200, "y": 100 } }),
        );
        let menu = node(10, "anchored", 4, &menu);
        let item = node(11, "view", 10, &sized([40., 40.], BLUE, &["click"]));
        let field = node(12, "ui.input", 10, &sized([40., 20.], BLUE, &["change"]));
        let opens = [popover(3, WINDOW, [100., 20.]).holds([menu, item, field])];
        let mut window = answers(triggers(&opens), &opens);

        turn(&mut window, 4, true);
        shows(&mut window, [([210., 110.], BLUE)]);
        left(&mut window, 210., 110.);
        assert_eq!(changes(&mut window), ["click 11"]);
        // On a field in it, and on nothing in it.
        shows(&mut window, [([210., 150.], BLUE), ([210., 170.], RED)]);
        left(&mut window, 210., 150.);
        left(&mut window, 210., 170.);
        assert_eq!(changes(&mut window), [] as [&str; 0]);
        left(&mut window, 260., 110.);
        assert_eq!(changes(&mut window), ["change 4 {\"open\":false}"]);
    }

    #[test]
    fn it_stays_open_where_it_is_told_to() {
        let button = boxed([100., 20.], [50., 20.], RED, &["change"]);
        let stays = json!({ "closeOnEscape": false, "closeOnPressOutside": false });
        let opens = [Opens::new("ui.popup", 3, WINDOW, button, stays)];
        let around = node(8, "view", WINDOW, &sized([20., 20.], BLUE, &["click"]));
        let mut window = answers([triggers(&opens), vec![around]].concat(), &opens);

        turn(&mut window, 4, true);
        window.key("escape");
        left(&mut window, 10., 10.);
        assert_eq!(changes(&mut window), ["click 8"]);
    }

    #[test]
    fn tab_goes_on_from_its_end_to_what_is_after_its_trigger() {
        let opens = [popover(3, WINDOW, [100., 20.]).holds([stop(10, 4), stop(11, 4)])];
        let mut window = answers(
            [
                vec![stop(7, WINDOW)],
                triggers(&opens),
                vec![stop(8, WINDOW), stop(9, WINDOW)],
            ]
            .concat(),
            &opens,
        );

        left(&mut window, 110., 30.);
        assert_eq!(focused(&mut window), ["focus 3", "focus 10"]);
        window.key("tab");
        assert_eq!(focused(&mut window), ["focus 11"]);
        window.key("tab");
        window.draw();
        assert_eq!(told(&mut window), ["change 4 {\"open\":false}", "focus 8"]);

        left(&mut window, 110., 30.);
        told(&mut window);
        window.key("shift-tab");
        window.draw();
        assert_eq!(told(&mut window), ["change 4 {\"open\":false}", "focus 3"]);
    }

    #[test]
    fn a_field_in_it_and_one_beside_its_trigger_are_typed_in() {
        for (takes, field) in [(true, 10), (false, 7)] {
            let button = boxed([100., 60.], [50., 20.], RED, &["change"]);
            let input = json!({ "autoFocus": true });
            let input = with(sized([50., 20.], BLUE, &["change"]), input);
            let popup = json!({ "takesKeyboard": takes });
            let mut opens = [Opens::new("ui.popup", 3, WINDOW, button, popup)];

            if takes {
                let [popup] = opens;

                opens = [popup.holds([node(10, "ui.input", 4, &input)])];
            }

            let beside = node(7, "ui.input", WINDOW, &input);
            let mut window = answers([vec![beside], triggers(&opens)].concat(), &opens);

            turn(&mut window, 4, true);
            told(&mut window);

            for key in ["h", "i", "left", "backspace", "space"] {
                window.key(key);
            }

            let typed: Vec<_> = window.heard().iter().map(|it| it["id"].clone()).collect();

            assert_eq!(typed, [field, field, field, field]);
            // The popup is still there.
            place(&mut window, 4);
        }
    }

    #[test]
    fn its_keys_are_not_those_of_the_toolbar_it_was_opened_from() {
        let bar = sized([200., 60.], RED, &[]);
        let opens = [popover(3, 2, [100., 20.]).holds([stop(10, 4), stop(11, 4)])];
        let mut window = answers(
            [
                vec![node(2, "ui.toolbar", WINDOW, &bar)],
                triggers(&opens),
                vec![stop(5, 2)],
            ]
            .concat(),
            &opens,
        );

        turn(&mut window, 4, true);
        assert_eq!(focused(&mut window), ["focus 10"]);
        window.key("right");
        assert_eq!(focused(&mut window), [] as [&str; 0]);
        window.key("escape");
        window.key("tab");
        told(&mut window);
        window.key("right");
        assert_eq!(focused(&mut window).len(), 1);
    }
}
