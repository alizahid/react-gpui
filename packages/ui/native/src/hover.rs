use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::{Duration, Instant},
};

use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, FocusHandle, InteractiveElement, IntoElement, ParentElement, Styled,
        Subscription, Task, Window, div, prelude::FluentBuilder,
    },
    json,
};

use crate::layer::{Hovered, Place, Placed, behind, close, escape, shows};

/// How long after a tooltip has closed the next one opens at once.
const WARM: Duration = Duration::from_millis(300);

thread_local! {
    /// When the pointer or the keyboard last left what had a tooltip open.
    static LEFT: Cell<Option<Instant>> = const { Cell::new(None) };
}

/// What has a tooltip or a hover card open.
#[derive(Default)]
struct Hover {
    trigger: Cell<bool>,
    card: Cell<bool>,
    keyboard: Cell<bool>,
    /// What opens or closes it after a while.
    coming: RefCell<Option<Task<()>>>,
}

/// What the keyboard is within while it is in a trigger, and what hears of it.
struct Keyboard {
    focus: FocusHandle,
    _heard: [Subscription; 2],
}

fn hover(trigger: Node, cx: &mut App) -> Rc<Hover> {
    trigger.keep(cx, |_| Rc::default())
}

/// What has a hover card while the pointer is on it, or a tooltip, which is a `hint`: a view's own
/// tooltip has the other name. It is around the control that it is about, which has the keyboard
/// and the clicks.
pub fn trigger(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let hint = node.flag("hint", cx);
    let trigger = div()
        .id(node.id())
        .flex()
        .flex_col()
        .when(hint, |trigger| {
            trigger
                .capture_any_mouse_down(move |_, _, cx| pressed(node, cx))
                .capture_key_down(move |event, _, cx| {
                    if matches!(event.keystroke.key.as_str(), "enter" | "space") {
                        pressed(node, cx);
                    }
                })
                .on_key_down(|event, window, cx| {
                    if escape(&event.keystroke, window, cx) {
                        cx.stop_propagation();
                    }
                })
        })
        .children(node.contents(window, cx));

    Placed {
        element: node.view(trigger, window, cx),
        place: Place::of(node, cx),
        focus: hint.then(|| keyboard(node, window, cx).focus.clone()),
        hovered: Some(Rc::new(move |on, window, cx| {
            hover(node, cx).trigger.set(on);
            changed(node, on, window, cx);
        })),
    }
    .into_any_element()
}

/// What a popup does as the pointer comes and goes: a hover card stays while it is there.
pub fn card(popup: Node) -> Hovered {
    Rc::new(move |on, window, cx| {
        let trigger = Place::named(&popup.prop("anchor", cx), cx).map(|place| place.node);

        if let Some(trigger) = trigger.filter(|trigger| trigger.is("ui.hover-trigger", cx)) {
            hover(trigger, cx).card.set(on);
            changed(trigger, on, window, cx);
        }
    })
}

/// Closes a tooltip. It is not back until the pointer or the keyboard is.
fn pressed(node: Node, cx: &mut App) {
    let hover = hover(node, cx);

    hover.coming.take();
    hover.keyboard.set(false);
    hover.trigger.set(false);

    if node.flag("open", cx) {
        close(node, cx);
    }
}

fn keyboard(node: Node, window: &mut Window, cx: &mut App) -> Rc<Keyboard> {
    node.keep(cx, |cx| {
        let focus = cx.focus_handle();
        let came = window.on_focus_in(&focus, cx, move |window, cx| {
            // A press gives it the keyboard too, and closes the tooltip.
            if window.last_input_was_keyboard() {
                hover(node, cx).keyboard.set(true);
                changed(node, true, window, cx);
            }
        });
        let left = window.on_focus_out(&focus, cx, move |_, window, cx| {
            if hover(node, cx).keyboard.replace(false) {
                changed(node, false, window, cx);
            }
        });

        Rc::new(Keyboard {
            focus,
            _heard: [came, left],
        })
    })
}

/// Opens or closes it, after its delay, as something came that has it open, or left.
fn changed(node: Node, came: bool, window: &Window, cx: &mut App) {
    let hover = hover(node, cx);
    let open = node.flag("open", cx);

    if !open {
        // It may have gone with the pointer on it.
        hover.card.set(false);
    }

    if !came && (hover.trigger.get() || hover.card.get() || hover.keyboard.get()) {
        return;
    }

    // What was coming is not any more.
    hover.coming.take();

    if open == came {
        return;
    }

    let hint = node.flag("hint", cx);
    let now = cx.background_executor().now();
    let soon = came
        && hint
        && (hover.keyboard.get()
            || shows("hint", window, cx)
            || LEFT.get().is_some_and(|left| now - left < WARM));
    let wait = node.prop(if came { "openDelay" } else { "closeDelay" }, cx);
    let wait = wait.as_f64().filter(|_| !soon).unwrap_or(0.) as u64;

    if hint && !came {
        LEFT.set(Some(now));
    }

    if wait == 0 {
        return node.send("change", json!({ "open": came }), cx);
    }

    let wait = cx.background_executor().timer(Duration::from_millis(wait));

    hover.coming.replace(Some(window.spawn(cx, async move |cx| {
        wait.await;
        cx.update(|window, cx| {
            // A key may have opened a dialog over it, with the pointer where it was.
            if !(came && behind(node, window, cx)) {
                node.send("change", json!({ "open": came }), cx);
            }
        })
        .ok();
    })));
}

#[cfg(test)]
mod tests {
    use std::slice::from_ref;

    use react_gpui::{
        gpui::{MouseButton, MouseDownEvent, MouseExitEvent, MouseMoveEvent},
        harness::{Harness, WINDOW, at},
        json,
    };

    use crate::{
        common::tests::node,
        layer::tests::{
            BLUE, GREEN, Opens, RED, answers, boxed, changes, dialog, left, place, popover, shows,
            sized, stop, triggers, turn, with,
        },
    };

    /// Something at a place, 50 by 20 with a button in it, that has a tooltip.
    fn tooltip(trigger: u32, parent: u32, at: [f32; 2]) -> Opens {
        let props = json!({ "hint": true, "openDelay": 500, "closeDelay": 0 });
        let props = with(boxed(at, [50., 20.], RED, &["change"]), props);
        let popup = json!({
            "hint": true,
            "takesKeyboard": false,
            "closeOnPressOutside": false,
        });

        Opens::new("ui.popup", trigger, parent, props, popup)
    }

    fn card(trigger: u32, at: [f32; 2]) -> Opens {
        let props = json!({ "openDelay": 500, "closeDelay": 200 });
        let props = with(boxed(at, [50., 20.], RED, &["change"]), props);
        let popup = json!({ "takesKeyboard": false, "closeOnPressOutside": false });

        Opens::new("ui.popup", trigger, WINDOW, props, popup)
    }

    fn opened(id: u32, open: bool) -> Vec<String> {
        vec![format!("change {id} {{\"open\":{open}}}")]
    }

    const NOTHING: Vec<String> = Vec::new();

    #[test]
    fn a_tooltip_opens_after_the_pointer_has_been_there_a_while() {
        let opens = [tooltip(3, WINDOW, [100., 20.])];
        let mut window = answers(triggers(&opens), &opens);

        // Not as the pointer goes over it.
        window.hover(110., 30.);
        window.wait(400);
        window.hover(10., 100.);
        window.wait(400);
        assert_eq!(changes(&mut window), NOTHING);

        window.hover(110., 30.);
        window.wait(400);
        window.hover(120., 30.);
        window.wait(50);
        assert_eq!(changes(&mut window), NOTHING);
        window.wait(50);
        assert_eq!(changes(&mut window), opened(3, true));
        assert_eq!(place(&mut window, 4), [95., 40., 60., 40.]);
        shows(&mut window, [([100., 50.], GREEN)]);

        // The pointer goes through it.
        window.hover(100., 50.);
        assert_eq!(changes(&mut window), opened(3, false));
    }

    #[test]
    fn a_delay_need_not_be_a_whole_number() {
        let props = boxed([100., 20.], [50., 20.], RED, &["change"]);
        let props = with(props, json!({ "openDelay": 333.3 }));
        let opens = [Opens::new("ui.popup", 3, WINDOW, props, json!({}))];
        let mut window = answers(triggers(&opens), &opens);

        window.hover(110., 30.);
        window.wait(300);
        assert_eq!(changes(&mut window), NOTHING);
        window.wait(50);
        assert_eq!(changes(&mut window), opened(3, true));
    }

    #[test]
    fn a_drag_over_it_opens_no_tooltip() {
        let opens = [tooltip(3, WINDOW, [100., 20.])];
        let drag = with(sized([40., 20.], BLUE, &[]), json!({ "drag": true }));
        let mut window = answers(
            [triggers(&opens), vec![node(8, "view", WINDOW, &drag)]].concat(),
            &opens,
        );

        window.hover(10., 10.);
        window.input(MouseDownEvent {
            position: at(10., 10.),
            click_count: 1,
            ..Default::default()
        });
        for x in [30., 105., 110.] {
            window.input(MouseMoveEvent {
                position: at(x, 28.),
                pressed_button: Some(MouseButton::Left),
                ..Default::default()
            });
        }
        window.wait(1000);
        assert_eq!(changes(&mut window), ["dragStart 8"]);
    }

    #[test]
    fn it_closes_as_the_pointer_leaves_the_window() {
        for opens in [tooltip(3, WINDOW, [0., 20.]), card(3, [0., 20.])] {
            let opens = [opens];
            let mut window = answers(triggers(&opens), &opens);

            window.hover(10., 30.);
            window.wait(500);
            assert_eq!(changes(&mut window), opened(3, true));
            window.input(MouseExitEvent {
                position: at(-5., 30.),
                ..Default::default()
            });
            window.wait(1000);
            assert_eq!(changes(&mut window), opened(3, false));
        }
    }

    #[test]
    fn a_tooltip_does_not_open_behind_a_dialog() {
        let opens = [tooltip(3, WINDOW, [100., 20.]), dialog(5, WINDOW, [0., 0.])];
        let mut window = answers(triggers(&opens), &opens);

        window.key("tab");
        window.hover(110., 30.);
        window.wait(300);
        // The pointer is over it still.
        window.key("enter");
        assert_eq!(changes(&mut window), opened(5, true));
        window.wait(1000);
        assert_eq!(changes(&mut window), NOTHING);
    }

    #[test]
    fn the_next_tooltip_opens_at_once() {
        let opens = [
            tooltip(3, WINDOW, [100., 20.]),
            tooltip(5, WINDOW, [200., 20.]),
        ];
        let mut window = answers(triggers(&opens), &opens);
        let mut to = |x: f32, ms: u64| {
            window.hover(x, 30.);
            window.wait(ms);
            changes(&mut window)
        };

        assert_eq!(to(110., 500), opened(3, true));
        assert_eq!(to(210., 0), [opened(5, true), opened(3, false)].concat());
        // With a little time between them.
        assert_eq!(to(10., 200), opened(5, false));
        assert_eq!(to(110., 0), opened(3, true));
        // And not with more.
        assert_eq!(to(10., 400), opened(3, false));
        assert_eq!(to(210., 400), NOTHING);
        assert_eq!(to(210., 100), opened(5, true));
    }

    #[test]
    fn a_tooltip_opens_at_once_as_the_keyboard_comes() {
        let opens = [tooltip(3, WINDOW, [100., 20.])];
        let mut window = answers(
            [triggers(&opens), vec![stop(10, 3), stop(11, WINDOW)]].concat(),
            &opens,
        );

        window.key("tab");
        assert_eq!(changes(&mut window), opened(3, true));
        window.key("tab");
        assert_eq!(changes(&mut window), opened(3, false));

        // By the keyboard, and not by the press that gives it that.
        window.wait(1000);
        window.hover(105., 25.);
        left(&mut window, 105., 25.);
        assert_eq!(changes(&mut window), ["click 10"]);
    }

    #[test]
    fn a_press_closes_a_tooltip_and_is_heard() {
        for button in [MouseButton::Left, MouseButton::Right] {
            let opens = [tooltip(3, WINDOW, [100., 20.])];
            let mut window = answers([triggers(&opens), vec![stop(10, 3)]].concat(), &opens);

            window.hover(105., 25.);
            window.wait(500);
            changes(&mut window);
            window.press(105., 25., button);

            let heard = changes(&mut window);

            assert_eq!(heard[..1], opened(3, false));
            assert_eq!(heard.len() == 2, button == MouseButton::Left);
            // It is not back while the pointer stays.
            window.hover(106., 25.);
            window.wait(1000);
            assert_eq!(changes(&mut window), NOTHING);

            // One that is yet to come does not.
            window.hover(10., 100.);
            window.wait(400);
            window.hover(105., 25.);
            window.wait(100);
            window.press(105., 25., MouseButton::Right);
            window.wait(1000);
            assert_eq!(changes(&mut window), NOTHING);
        }
    }

    #[test]
    fn a_key_that_presses_what_a_tooltip_is_about_closes_it() {
        let opens = [tooltip(3, WINDOW, [100., 20.])];
        let mut window = answers([triggers(&opens), vec![stop(10, 3)]].concat(), &opens);

        window.key("tab");
        assert_eq!(changes(&mut window), opened(3, true));
        window.key("enter");

        let heard = changes(&mut window);

        assert_eq!(heard[..1], opened(3, false));
        assert!(heard[1].starts_with("click 10"), "{heard:?}");
    }

    #[test]
    fn escape_closes_a_tooltip_and_not_the_dialog_it_is_in() {
        // By the pointer, with the keyboard somewhere else, and by the keyboard.
        for by_pointer in [true, false] {
            let inner = tooltip(5, 4, [0., 0.]);
            let outer = dialog(3, WINDOW, [0., 0.]).holds(
                [
                    vec![stop(12, 4)],
                    triggers(from_ref(&inner)),
                    vec![stop(10, 5)],
                ]
                .concat(),
            );
            let opens = [outer, inner];
            let mut window = answers(triggers(&opens[..1]), &opens);

            turn(&mut window, 4, true);

            if by_pointer {
                window.hover(165., 85.);
                window.wait(500);
            } else {
                window.key("tab");
            }

            assert_eq!(changes(&mut window), opened(5, true));
            window.key("escape");
            assert_eq!(changes(&mut window), opened(6, false));
            window.key("escape");
            assert_eq!(changes(&mut window), opened(4, false));
        }
    }

    #[test]
    fn escape_closes_a_tooltip_wherever_the_keyboard_is() {
        let opens = [tooltip(3, WINDOW, [100., 20.])];
        let mut window = answers([triggers(&opens), vec![stop(10, WINDOW)]].concat(), &opens);

        window.key("tab");
        window.hover(110., 30.);
        window.wait(500);
        assert_eq!(changes(&mut window), opened(3, true));
        window.key("escape");
        assert_eq!(changes(&mut window), opened(4, false));
    }

    #[test]
    fn a_hover_card_stays_while_the_pointer_is_on_it() {
        let opens = [card(3, [100., 20.])];
        let mut window = answers(triggers(&opens), &opens);
        let to = |window: &mut Harness, x: f32, y: f32, ms: u64| {
            window.hover(x, y);
            window.wait(ms);
            changes(window)
        };

        assert_eq!(to(&mut window, 110., 30., 400), NOTHING);
        assert_eq!(to(&mut window, 110., 30., 100), opened(3, true));
        // By way of neither, for less than it takes to close.
        assert_eq!(to(&mut window, 200., 30., 100), NOTHING);
        assert_eq!(to(&mut window, 100., 70., 1000), NOTHING);
        assert_eq!(to(&mut window, 110., 30., 1000), NOTHING);
        assert_eq!(to(&mut window, 200., 30., 200), opened(3, false));
        // And it takes as long again.
        assert_eq!(to(&mut window, 110., 30., 400), NOTHING);
    }

    #[test]
    fn a_hover_card_stays_while_what_opened_from_inside_it_is_open() {
        let inner = popover(5, 4, [0., 0.]);
        let opens = [
            card(3, [100., 20.]).holds(triggers(from_ref(&inner))),
            inner,
        ];
        let mut window = answers(triggers(&opens[..1]), &opens);

        window.hover(110., 30.);
        window.wait(500);
        assert_eq!(changes(&mut window), opened(3, true));
        left(&mut window, 100., 50.);
        assert_eq!(changes(&mut window), opened(5, true));

        // It hangs out of the card, and the pointer goes over that and then over nothing.
        let [x, y, width, height] = place(&mut window, 6);

        for (x, y) in [(x + width / 2., y + height - 5.), (250., 190.)] {
            window.hover(x, y);
            window.wait(1000);
            assert_eq!(changes(&mut window), NOTHING);
        }

        left(&mut window, 250., 190.);
        window.wait(1000);
        assert_eq!(
            changes(&mut window),
            [opened(6, false), opened(3, false)].concat()
        );
    }

    #[test]
    fn a_hover_card_is_not_opened_by_the_keyboard() {
        let opens = [card(3, [100., 20.])];
        let mut window = answers([triggers(&opens), vec![stop(10, 3)]].concat(), &opens);

        shows(&mut window, [([105., 25.], BLUE)]);
        window.key("tab");
        window.wait(1000);
        assert_eq!(changes(&mut window), NOTHING);
    }
}
