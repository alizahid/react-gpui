//! A slider. gpui-base works out the value there is where the pointer is, and the one a key goes
//! to. The value itself is JavaScript's: each frame shows what the `value` prop says.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};

use gpui_base::{
    ElementExt, ValueMapping,
    slider::{SliderEvent, SliderState, SliderValue},
};
use react_gpui::{
    Json, Node,
    gpui::{
        AccessibleAction, AnyElement, App, AppContext, Axis, Bounds, Entity, FocusHandle,
        InteractiveElement, IntoElement, MouseButton, MouseMoveEvent, MouseUpEvent, Orientation,
        ParentElement, Pixels, Point, StatefulInteractiveElement, Styled, Subscription, Window,
        accesskit::ActionData, canvas, div, prelude::FluentBuilder, px, relative,
    },
    json,
};

use crate::common::{around, axis, inert, kept, place};

/// What a slider keeps from frame to frame.
#[derive(Clone)]
struct Slide {
    state: Entity<SliderState>,
    logarithmic: Rc<Cell<bool>>,
    /// Where it is, its padding too.
    whole: Rc<Cell<Bounds<Pixels>>>,
    /// What each thumb has the keyboard by: the one a range starts at, and the other.
    thumbs: Rc<RefCell<[Option<FocusHandle>; 2]>>,
    held: Rc<Cell<Option<Held>>>,
    /// Where the pointer last had it go. On macOS GPUI tells of one that is held still over and
    /// over.
    last: Rc<Cell<Option<Point<Pixels>>>>,
    _heard: Rc<Subscription>,
}

/// The thumb the pointer has hold of.
#[derive(Clone, Copy)]
struct Held {
    /// It is the one a range starts at.
    start: bool,
    /// Where it was pressed, until the pointer has gone as far as GPUI has it go for a drag. A
    /// press on a thumb does not move it.
    from: Option<Point<Pixels>>,
}

impl Slide {
    /// Has a thumb go where the pointer does, until it is let go, and gives it the keyboard.
    fn hold(&self, start: bool, from: Option<Point<Pixels>>, window: &mut Window, cx: &mut App) {
        // Of two thumbs over each other the one in front hears of a press first, and has it.
        if self.held.get().is_some_and(|held| held.from == from) {
            return;
        }

        self.held.set(Some(Held { start, from }));
        self.last.set(None);

        if let Some(focus) = &self.thumbs.borrow()[usize::from(!start)] {
            window.focus(focus, cx);
        }
    }

    fn drag(&self, axis: Axis, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
        let Some(Held { start, from }) = self.held.get() else {
            return;
        };
        let Some(from) = from else {
            if self.last.replace(Some(to)) != Some(to) {
                self.state.update(cx, |state, cx| {
                    state.update_value_by_position(axis, to, start, window, cx);
                });
            }
            return;
        };
        let by = match axis {
            Axis::Horizontal => to.x - from.x,
            Axis::Vertical => from.y - to.y,
        };

        if by.abs() > px(2.) {
            let state = self.state.read(cx);
            let at = state.percentage();
            // Of two in one place, the one that has anywhere to go that way.
            let start = if state.value().is_range() && at.start == at.end {
                at.start >= 1. || at.end > 0. && by < px(0.)
            } else {
                start
            };

            self.hold(start, None, window, cx);
            // From there on: there may be no other move before it is let go.
            self.drag(axis, to, window, cx);
        }
    }

    fn let_go(&self, cx: &mut App) {
        if self.held.take().is_some() {
            // Not by `handle_release`, which says nothing of a press on a thumb that did not move it.
            self.state.update(cx, |state, cx| {
                cx.emit(SliderEvent::Release(state.value()));
            });
        }
    }
}

fn slide(node: Node, cx: &mut App) -> Slide {
    node.keep(cx, |cx| {
        let state = cx.new(|_| SliderState::new());
        let heard = cx.subscribe(&state, move |_, event, cx| {
            let (event, value) = match event {
                SliderEvent::Change(value) => ("change", value),
                SliderEvent::Release(value) => ("release", value),
            };
            let (scale, given) = (Scale::of(node, cx), given(node, cx));
            let value: Vec<_> = match value {
                SliderValue::Single(value) => vec![*value],
                SliderValue::Range(start, end) => vec![*start, *end],
            }
            .into_iter()
            .map(|at| scale.exact(at, &given))
            .collect();

            // For each move of the pointer, and most of those are within one step.
            if event == "release" || value != given {
                node.send(event, json!({ "value": value }), cx);
            }
        });

        Slide {
            state,
            logarithmic: Rc::default(),
            whole: Rc::default(),
            thumbs: Rc::default(),
            held: Rc::default(),
            last: Rc::default(),
            _heard: Rc::new(heard),
        }
    })
}

fn number(value: &Json) -> f64 {
    value.as_f64().unwrap_or_default()
}

/// The value the app gives it: one, or where a range starts and ends.
fn given(node: Node, cx: &App) -> Vec<f64> {
    match node.prop("value", cx) {
        Json::Array(ends) if ends.len() == 2 => ends.iter().map(number).collect(),
        value => vec![number(&value)],
    }
}

/// How a slider's numbers are those of gpui-base, which counts in 32 bits. They do not tell a
/// minute of this year from the next, so it is given how far each is from `min`.
struct Scale {
    min: f64,
    max: f64,
    step: f64,
    logarithmic: bool,
    from: f64,
}

impl Scale {
    fn of(node: Node, cx: &App) -> Self {
        let [min, max, step] = ["min", "max", "step"].map(|name| number(&node.prop(name, cx)));
        // gpui-base stops the app over a scale of this kind that starts at nothing.
        let logarithmic = node.prop("mapping", cx) == "logarithmic"
            && 0. < min as f32
            && (min as f32) < max as f32;

        Self {
            min,
            max,
            step,
            logarithmic,
            from: if logarithmic { 0. } else { min },
        }
    }

    fn inside(&self, value: f64) -> f64 {
        value.min(self.max).max(self.min)
    }

    fn along(&self, value: f64) -> f32 {
        (self.inside(value) - self.from) as f32
    }

    /// The number that was meant, where 32 bits have 0.1 as 0.10000000149.
    fn exact(&self, at: f32, given: &[f64]) -> f64 {
        // An end that has not moved is where it was, though that be on no step.
        let ends = given
            .iter()
            .filter(|&&end| self.inside(end) == end)
            .chain([&self.min, &self.max]);

        if let Some(&end) = ends.into_iter().find(|&&end| self.along(end) == at) {
            return end;
        }

        let (value, size) = if self.step > 0. {
            let steps = ((f64::from(at) + self.from - self.min) / self.step).round();

            (self.min + steps * self.step, self.step)
        } else {
            // As many digits as 32 bits have for sure.
            let at: f64 = format!("{at:.6e}").parse().unwrap_or_default();

            (self.from + at, at.abs() / 1000.)
        };
        // Past these are the digits the sum has left, as in 0.30000000000000004.
        let places = (9. - size.log10().floor()).clamp(0., 100.) as usize;

        // Not `-0`.
        format!("{value:.places$}").parse().unwrap_or(value) + 0.
    }
}

/// Has the slider be as its props say. Each of these asks for another frame, so none is set to
/// what it is.
fn settle(node: Node, slide: &Slide, window: &mut Window, cx: &mut App) {
    let scale = Scale::of(node, cx);
    let logarithmic = scale.logarithmic;
    let [min, max] = [scale.min, scale.max].map(|end| scale.along(end));
    let step = scale.step as f32;
    let value = match given(node, cx)[..] {
        [start, end] => {
            SliderValue::Range(scale.along(start.min(end)), scale.along(start.max(end)))
        }
        [value, ..] => SliderValue::Single(scale.along(value)),
        [] => SliderValue::default(),
    };

    slide.state.update(cx, |state, cx| {
        if slide.logarithmic.replace(logarithmic) != logarithmic {
            let fresh = SliderState::new().min(min).max(max);

            *state = if logarithmic {
                fresh.mapping(ValueMapping::Logarithmic)
            } else {
                fresh
            };
        }
        // The one that is out of the way of the other goes first: on such a scale the start may
        // at no time be past the end.
        if min >= state.max_value() && max != state.max_value() {
            state.set_max(max, window, cx);
        }
        if min != state.min_value() {
            state.set_min(min, window, cx);
        }
        if max != state.max_value() {
            state.set_max(max, window, cx);
        }
        if step != state.step_value() {
            state.set_step(step, window, cx);
        }
        if value != state.value() {
            state.set_value(value, window, cx);
        }
    });
}

/// Pressing anywhere on it moves the nearer thumb there, and the press can go on as a drag.
///
/// Not by `SliderTrack` and `SliderThumb`, which have GPUI drag something: that takes `:active`,
/// `:hover` and the cursor away while it goes on, and a range has none from its track.
pub fn slider(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let slide = slide(node, cx);

    settle(node, &slide, window, cx);

    let axis = axis(node, Axis::Horizontal, cx);
    let disabled = node.flag("disabled", cx);
    // The copy that follows a drag is not where the slider is.
    let copied = node.copied(cx);
    let state = slide.state.clone();

    if disabled {
        // Told to nobody now, and not by the next press once it no longer is.
        slide.let_go(cx);
    }

    let slider = div()
        .id(node.id())
        .flex()
        .when(axis == Axis::Horizontal, Styled::flex_col)
        .when(!copied && !disabled, |slider| {
            let pressed = slide.clone();

            slider
                .on_mouse_down(MouseButton::Left, move |event, window, cx| {
                    // What it is in would move the window by it, or be dragged.
                    cx.stop_propagation();

                    // On a thumb, which is not to go to the middle of the pointer.
                    if (pressed.held.get()).is_some_and(|held| held.from == Some(event.position)) {
                        return;
                    }

                    let state = pressed.state.read(cx);
                    let (at, bounds) = (state.percentage(), state.bounds());
                    let middle = (at.start + at.end) / 2.;
                    let start = state.value().is_range()
                        && match axis {
                            Axis::Horizontal => {
                                event.position.x < bounds.left() + bounds.size.width * middle
                            }
                            Axis::Vertical => {
                                event.position.y > bounds.bottom() - bounds.size.height * middle
                            }
                        };

                    pressed.hold(start, Some(event.position), window, cx);
                    pressed.state.update(cx, |state, cx| {
                        state.update_value_by_position(axis, event.position, start, window, cx);
                    });
                })
                .child(follow(slide.clone(), axis))
        })
        // The thumbs and the pointer go by what is inside the padding, as the track does.
        .child(
            div()
                .relative()
                .size_full()
                .flex()
                .when(axis == Axis::Horizontal, Styled::flex_col)
                .justify_center()
                .children(node.contents(window, cx))
                .when(!copied, |inside| {
                    inside.on_prepaint(move |bounds, _, cx| {
                        if state.read(cx).bounds() != bounds {
                            state.update(cx, |state, _| state.set_bounds(bounds));
                        }
                    })
                }),
        );

    node.view(kept(inert(slider, disabled)), window, cx)
}

/// Hears the pointer wherever it is in the window, or out of it, while it has hold of a thumb.
fn follow(slide: Slide, axis: Axis) -> impl IntoElement {
    canvas(
        |_, _, _| (),
        move |bounds, (), window, _| {
            let moved = slide.clone();

            slide.whole.set(bounds);
            window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                if phase.capture() && event.dragging() {
                    moved.drag(axis, event.position, window, cx);
                } else if phase.capture() {
                    // Let go while the slider was not drawn, to hear of it.
                    moved.let_go(cx);
                }
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                if phase.capture() && event.button == MouseButton::Left {
                    slide.let_go(cx);
                }
            });
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

/// What of the track is chosen: up to the thumb, or from one thumb to the other.
pub fn indicator(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let contents = node.contents(window, cx);
    let indicator = div().id(node.id()).flex().flex_col().absolute();
    let indicator = match around(node, "ui.slider", cx) {
        Some(around) => {
            let at = slide(around, cx).state.read(cx).percentage();
            let (start, long) = (relative(at.start), relative(at.end - at.start));

            match axis(around, Axis::Horizontal, cx) {
                Axis::Horizontal => indicator.top_0().bottom_0().left(start).w(long),
                Axis::Vertical => indicator.left_0().right_0().bottom(start).h(long),
            }
        }
        None => indicator,
    };

    node.view(indicator.children(contents), window, cx)
}

/// How far a key moves a thumb, as far as gpui-base has it move a slider's one thumb.
fn stride(key: &str, step: f32, range: f32) -> Option<f32> {
    Some(match key {
        "right" | "up" => step,
        "left" | "down" => -step,
        "pageup" => step * 10.,
        "pagedown" => step * -10.,
        "home" => -range,
        "end" => range,
        _ => return None,
    })
}

/// It has the keyboard, and is what a screen reader finds. gpui-base has the slider itself do
/// both, and there only the end of a range can be moved without the mouse.
pub fn thumb(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(around) = around(node, "ui.slider", cx) else {
        return div().into_any_element();
    };
    let focus = node.focus(None, window, cx);
    let axis = axis(around, Axis::Horizontal, cx);
    let slide = slide(around, cx);
    let state = slide.state.clone();
    let start =
        state.read(cx).value().is_range() && place(node, "ui.slider-thumb", "ui.slider", cx).0 == 1;
    let disabled = around.flag("disabled", cx) || node.copied(cx);

    if !node.copied(cx) {
        slide.thumbs.borrow_mut()[usize::from(!start)] = Some(focus.clone());
    }

    let own = move |state: &SliderState| {
        if start {
            state.value().start()
        } else {
            state.value().end()
        }
    };
    let now = state.read(cx);
    let (step, range) = (now.accessibility_step(), now.max_value() - now.min_value());
    let scale = Scale::of(around, cx);
    let value = scale.exact(own(now), &given(around, cx));
    let by = |by: f32| {
        let state = state.clone();

        move |_: Option<&ActionData>, window: &mut Window, cx: &mut App| {
            state.update(cx, |state, cx| state.step_thumb(start, by, window, cx));
        }
    };
    let thumb = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_none()
        // Or a press on one that is off would take the keyboard from what has it.
        .when(!disabled || focus.is_focused(window), |thumb| {
            thumb.track_focus(&focus)
        })
        .aria_numeric_value(value)
        .aria_min_numeric_value(scale.min)
        .aria_max_numeric_value(scale.max)
        .aria_numeric_value_step(step.into())
        .aria_orientation(match axis {
            Axis::Horizontal => Orientation::Horizontal,
            Axis::Vertical => Orientation::Vertical,
        })
        .when(!disabled, |thumb| {
            let set = state.clone();

            thumb
                .on_a11y_action(AccessibleAction::Increment, by(step))
                .on_a11y_action(AccessibleAction::Decrement, by(-step))
                .on_a11y_action(AccessibleAction::SetValue, move |data, window, cx| {
                    if let Some(ActionData::NumericValue(value)) = data {
                        set.update(cx, |state, cx| {
                            state.step_thumb(start, scale.along(*value) - own(state), window, cx);
                        });
                    }
                })
                .on_mouse_down(MouseButton::Left, move |event, window, cx| {
                    slide.hold(start, Some(event.position), window, cx);

                    // The slider hears it next and keeps it, but for one on what is outside of it.
                    if !slide.whole.get().contains(&event.position) {
                        cx.stop_propagation();
                    }
                })
        })
        .children(node.contents(window, cx));

    // On a line across the slider, with no width, so that its middle is where the value is.
    let line = div().absolute().flex().items_center().justify_center();
    let at = state.read(cx).percentage();
    let at = relative(if start { at.start } else { at.end });
    let line = match axis {
        Axis::Horizontal => line.top_0().bottom_0().left(at).w_0(),
        Axis::Vertical => line.left_0().right_0().bottom(at).h_0(),
    };

    line.when(!disabled, |line| {
        // Not on the thumb, whose `onKeyDown` would not hear of a key that is taken here.
        line.on_key_down(move |event, window, cx| {
            let key = &event.keystroke;

            if let Some(by) = stride(&key.key, step, range)
                && !key.modifiers.modified()
            {
                state.update(cx, |state, cx| state.step_thumb(start, by, window, cx));
                cx.stop_propagation();
            }
        })
    })
    .child(node.view(kept(thumb), window, cx))
    .into_any_element()
}

#[cfg(test)]
pub mod tests {
    use react_gpui::{
        gpui::{Modifiers, MouseDownEvent, MouseMoveEvent, MouseUpEvent},
        harness::{Harness, WINDOW, at, spoken},
    };

    use super::*;
    use crate::common::tests::{node, told};

    /// A slider of 200 by 20, at the corner of the window, that stores what it tells of. Its track
    /// is red and 10 tall, what is chosen of it green, and each thumb blue and 10 wide.
    fn nodes(props: &Json) -> Vec<Json> {
        let ends = props["value"].as_array().map_or(1, Vec::len);
        let down = props["orientation"] == "vertical";
        let size = |along: &str, across: &str| {
            if down {
                json!({ "width": across, "height": along })
            } else {
                json!({ "width": along, "height": across })
            }
        };
        let style =
            |size: Json, color: &str| json!([{ "d": { "size": size, "background": color } }]);
        let mut slider = json!({
            "events": ["change", "release"],
            "max": 100,
            "min": 0,
            "step": 1,
            "style": style(size("200px", "20px"), "#000000"),
        });

        slider
            .as_object_mut()
            .unwrap()
            .extend(props.as_object().unwrap().clone());

        let mut nodes = vec![
            node(2, "ui.slider", WINDOW, &slider),
            node(
                3,
                "view",
                2,
                &json!({ "style": style(size("100%", "10px"), "#ff0000") }),
            ),
            node(
                4,
                "ui.slider-indicator",
                3,
                &json!({ "style": [{ "d": { "background": "#00ff00" } }] }),
            ),
        ];

        for thumb in 0..ends as u32 {
            nodes.push(node(
                5 + thumb,
                "ui.slider-thumb",
                2,
                &json!({
                    "aria-label": "Volume",
                    "events": ["focus"],
                    "role": "Slider",
                    "style": style(size("10px", "10px"), "#0000ff"),
                }),
            ));
        }

        nodes.concat()
    }

    fn window(props: &Json) -> Harness {
        let mut window = Harness::with(300., 300., &[crate::module]);
        let Json::Array(slider) = &nodes(props)[1] else {
            unreachable!()
        };

        window.activate();
        window.run(&format!(
            "globalThis.__dispatch = (kind, payload) => {{
                 if (kind !== 'event') return;
                 for (const event of [JSON.parse(payload)].flat()) {{
                     heard.push(event);
                     if (event.type === 'change') {{
                         const [one, two] = event.sent.value;
                         const value = two === undefined ? one : [one, two];
                         __host('commit', JSON.stringify([['props', 2, {{ ...{}, value }}]]));
                     }}
                 }}
             }}; ''",
            slider[2]
        ));
        window.commit(nodes(props).into());
        window.draw();
        window
    }

    pub fn down(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseDownEvent {
            button: MouseButton::Left,
            position: at(x, y),
            modifiers: Modifiers::default(),
            click_count: 1,
            first_mouse: false,
        });
    }

    pub fn drag(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseMoveEvent {
            position: at(x, y),
            pressed_button: Some(MouseButton::Left),
            modifiers: Modifiers::default(),
        });
    }

    pub fn up(window: &mut Harness, x: f32, y: f32) {
        window.input(MouseUpEvent {
            button: MouseButton::Left,
            position: at(x, y),
            modifiers: Modifiers::default(),
            click_count: 1,
        });
    }

    pub const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    pub const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);
    pub const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);

    #[test]
    fn the_thumb_is_where_the_value_is_and_goes_where_it_is_pressed() {
        let mut window = window(&json!({ "value": 50 }));

        assert_eq!(
            [90., 100., 110.].map(|x| window.color(x, 10.)),
            [GREEN, BLUE, RED]
        );
        // Beside the track, still on the slider.
        down(&mut window, 40., 2.);
        window.draw();
        assert_eq!(
            [30., 40., 50.].map(|x| window.color(x, 10.)),
            [GREEN, BLUE, RED]
        );
        // Past its end, and outside the slider.
        drag(&mut window, 50., 100.);
        drag(&mut window, 60., 100.);
        drag(&mut window, 290., 100.);
        up(&mut window, 290., 100.);
        assert_eq!(
            told(&mut window),
            [
                r#"change 2 {"value":[20]}"#,
                "focus 5",
                r#"change 2 {"value":[25]}"#,
                r#"change 2 {"value":[30]}"#,
                r#"change 2 {"value":[100]}"#,
                r#"release 2 {"value":[100]}"#,
            ]
        );
    }

    #[test]
    fn a_vertical_one_starts_at_the_bottom() {
        let mut window = window(&json!({ "value": 25, "orientation": "vertical" }));

        assert_eq!(
            [140., 150., 160.].map(|y| window.color(10., y)),
            [RED, BLUE, GREEN]
        );
        down(&mut window, 10., 20.);
        up(&mut window, 10., 20.);
        window.key("down");
        assert_eq!(told(&mut window)[0], r#"change 2 {"value":[90]}"#);
    }

    #[test]
    fn the_nearer_thumb_of_a_range_moves_and_has_the_keys() {
        let mut window = window(&json!({ "value": [20, 80] }));

        assert_eq!(
            [20., 40., 100., 160., 180.].map(|x| window.color(x, 10.)),
            [RED, BLUE, GREEN, BLUE, RED]
        );
        down(&mut window, 60., 10.);
        up(&mut window, 60., 10.);
        window.key("left");
        assert_eq!(
            told(&mut window),
            [
                r#"change 2 {"value":[30,80]}"#,
                "focus 5",
                r#"release 2 {"value":[30,80]}"#,
                r#"change 2 {"value":[29,80]}"#,
                r#"release 2 {"value":[29,80]}"#,
            ]
        );
        window.key("tab");
        window.key("home");
        assert_eq!(
            told(&mut window)[..2],
            ["focus 6", r#"change 2 {"value":[29,29]}"#]
        );
    }

    #[test]
    fn a_press_on_a_thumb_gives_it_the_keyboard_and_does_not_move_it() {
        let mut window = window(&json!({ "value": 50 }));

        down(&mut window, 102., 10.);
        up(&mut window, 102., 10.);
        window.key("pageup");

        let heard = told(&mut window);

        assert_eq!(heard[0], "focus 5", "{heard:?}");
        assert_eq!(
            heard
                .iter()
                .find(|told| told.starts_with("change"))
                .unwrap(),
            r#"change 2 {"value":[60]}"#
        );
    }

    #[test]
    fn a_press_on_the_thumb_of_a_disabled_one_does_not_take_the_keyboard() {
        let mut window = window(&json!({ "value": 50, "disabled": true }));

        window.commit(node(9, "ui.button", WINDOW, &json!({ "events": ["blur"] })).into());
        window.call("focus", json!({ "id": 9, "focus": true }));
        window.press(100., 10., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn a_disabled_one_takes_no_press_and_no_key() {
        let mut window = window(&json!({ "value": 50, "disabled": true }));

        down(&mut window, 40., 10.);
        up(&mut window, 40., 10.);
        window.key("tab");
        window.key("right");
        assert!(
            !told(&mut window)
                .iter()
                .any(|told| told.starts_with("change"))
        );
        assert_eq!(window.color(100., 10.), BLUE);
    }

    #[test]
    fn one_that_the_app_does_not_move_stays() {
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.commit(nodes(&json!({ "value": 50 })).into());
        window.draw();
        window.press(40., 10., MouseButton::Left);
        window.draw();
        assert_eq!(
            told(&mut window).first().unwrap(),
            r#"change 2 {"value":[20]}"#
        );
        assert_eq!(window.color(100., 10.), BLUE);
        // Each time, though it is where it was asked to go the last.
        window.press(40., 10., MouseButton::Left);
        assert_eq!(
            told(&mut window).first().unwrap(),
            r#"change 2 {"value":[20]}"#
        );
    }

    #[test]
    fn a_scale_by_powers_has_the_same_room_for_each() {
        let mut window = window(
            &json!({ "min": 1, "max": 10000, "step": 0, "value": 100, "mapping": "logarithmic" }),
        );

        assert_eq!(window.color(100., 10.), BLUE);
        // One that starts at nothing has none, and is as any other.
        for (min, max) in [(0, 100), (200, 300), (1, 2), (5, 5), (9, 3)] {
            window.commit(json!([["props", 2, { "min": min, "max": max, "step": 1, "value": min, "mapping": "logarithmic" }]]));
            window.draw();
        }
    }

    #[test]
    fn a_screen_reader_hears_a_slider_with_its_value_and_may_move_it() {
        let read = spoken(
            &[crate::module],
            nodes(&json!({ "value": [20, 80] })).into(),
            5,
        );
        let focus = read["gpui_focus"].as_str().unwrap();
        let aria = &read["nodes"][focus]["aria"];

        assert_eq!(aria["role"], "Slider", "{aria}");
        assert_eq!(aria["label"], "Volume", "{aria}");
        assert_eq!(aria["numeric_value"], 20.0, "{aria}");
        assert_eq!(aria["max_numeric_value"], 100.0, "{aria}");
    }

    /// As `window`, with an app that stores what `store` makes of what it is told.
    fn storing(props: &Json, store: &str) -> Harness {
        let mut window = window(props);

        window.run(&format!(
            "globalThis.__dispatch = (told => (kind, payload) => {{
                 const event = JSON.parse(payload);
                 if (kind === 'event' && event.type === 'change') {{
                     heard.push(event);
                     told(kind, JSON.stringify({{ ...event, sent: {{ value: event.sent.value.map({store}) }} }}));
                     heard.pop();
                 }} else {{
                     told(kind, payload);
                 }}
             }})(globalThis.__dispatch); ''"
        ));
        window
    }

    fn changes(window: &mut Harness) -> Vec<String> {
        told(window)
            .into_iter()
            .filter_map(|told| Some(told.strip_prefix("change 2 ")?.to_owned()))
            .collect()
    }

    /// The slider in a view.
    fn put_in(window: &mut Harness, props: &Json) {
        window.commit(json!([
            ["create", 20, "view"],
            ["props", 20, props],
            ["append", WINDOW, 20],
            ["append", 20, 2],
        ]));
    }

    #[test]
    fn a_press_on_the_track_of_a_range_goes_on_as_a_drag() {
        let mut window = window(&json!({ "value": [20, 80] }));

        down(&mut window, 60., 2.);
        drag(&mut window, 65., 2.);
        drag(&mut window, 80., 2.);
        up(&mut window, 80., 2.);
        assert_eq!(changes(&mut window).last().unwrap(), r#"{"value":[40,80]}"#);
    }

    #[test]
    fn a_press_that_moves_nothing_still_gives_the_nearer_thumb_the_keys() {
        let mut window = window(&json!({ "value": [20, 80], "step": 10 }));

        // The thumb is from 35 to 45, and a step is 20.
        down(&mut window, 48., 10.);
        up(&mut window, 48., 10.);
        window.key("right");
        assert_eq!(changes(&mut window), [r#"{"value":[30,80]}"#]);
    }

    #[test]
    fn each_value_is_told_once_and_as_the_number_that_was_meant() {
        let mut one = window(&json!({ "value": 0, "max": 1, "step": 0.1 }));

        down(&mut one, 2., 2.);

        for x in 10..200 {
            drag(&mut one, x as f32, 2.);
        }

        let wanted: Vec<_> = (1..=9)
            .map(|tenth| format!(r#"{{"value":[0.{tenth}]}}"#))
            .collect();

        assert_eq!(
            changes(&mut one),
            [&wanted[..], &[r#"{"value":[1]}"#.to_owned()]].concat()
        );

        // Whatever sum it comes from: this is where 32 bits, or 64, have something else.
        for (props, at, value) in [
            (json!({ "min": -0.3, "max": 0.3, "step": 0.1 }), 100., "0"),
            (json!({ "min": 0, "max": 1, "step": 0 }), 67., "0.335"),
            (
                json!({ "min": 1_766_620_812_345u64, "max": 1_769_212_812_345u64, "step": 86_400_000 }),
                100.,
                "1767916812345",
            ),
        ] {
            let mut all = props;

            all["value"] = all["min"].clone();

            let mut one = window(&all);

            down(&mut one, at, 2.);
            assert_eq!(changes(&mut one), [format!(r#"{{"value":[{value}]}}"#)]);
        }
    }

    #[test]
    fn a_drag_past_the_end_is_at_the_end_though_no_step_is() {
        let mut window = window(&json!({ "min": -5, "max": -1.9, "step": 1, "value": -5 }));

        down(&mut window, 100., 2.);
        drag(&mut window, 110., 2.);
        drag(&mut window, 290., 2.);
        assert_eq!(changes(&mut window).last().unwrap(), r#"{"value":[-1.9]}"#);
    }

    #[test]
    fn a_key_goes_by_a_minute_of_this_year() {
        let mut window = window(&json!({
            "min": 1_766_620_800, "max": 1_766_707_200, "step": 60, "value": 1_766_664_000,
        }));

        window.key("tab");
        window.key("right");
        assert_eq!(changes(&mut window), [r#"{"value":[1766664060]}"#]);
    }

    #[test]
    fn an_end_that_is_not_moved_is_told_as_it_was_given() {
        let mut window = window(&json!({ "value": [20.5, 80] }));

        down(&mut window, 180., 2.);
        assert_eq!(changes(&mut window), [r#"{"value":[20.5,90]}"#]);
    }

    #[test]
    fn a_thumb_hears_a_press_and_is_active_until_it_is_let_go() {
        let mut window = window(&json!({ "value": 50 }));

        window.commit(json!([["props", 5, {
            "events": ["mouseDown"],
            "style": [
                { "d": { "size": { "width": "10px", "height": "10px" }, "background": "#0000ff" } },
                { "s": "active", "d": { "background": "#ff00ff" } },
            ],
        }]]));
        down(&mut window, 100., 10.);
        assert!(told(&mut window).contains(&"mouseDown 5".to_owned()));
        assert_eq!(window.color(100., 10.), Some([255, 0, 255]));
        drag(&mut window, 105., 10.);
        drag(&mut window, 120., 10.);
        assert_eq!(window.color(120., 10.), Some([255, 0, 255]));
        up(&mut window, 120., 10.);
        assert_eq!(window.color(120., 10.), BLUE);
    }

    #[test]
    fn a_press_on_it_does_not_move_the_window_nor_drag_what_it_is_in() {
        let mut window = window(&json!({ "value": 50 }));

        put_in(&mut window, &json!({ "dragWindow": true }));
        // GPUI's window for tests panics when it is moved.
        window.press(40., 10., MouseButton::Left);
        window.commit(json!([["props", 20, { "drag": true, "events": ["dragStart"] }]]));
        told(&mut window);

        // Its track, and then its thumb.
        for (x, y) in [(60., 2.), (80., 10.)] {
            down(&mut window, x, y);
            drag(&mut window, x + 5., y);
            drag(&mut window, x + 20., y);
            up(&mut window, x + 20., y);
        }

        assert_eq!(
            told(&mut window).last().unwrap(),
            r#"release 2 {"value":[50]}"#
        );
    }

    #[test]
    fn one_that_is_disabled_lets_go_and_keeps_a_press_to_itself() {
        let mut window = window(&json!({ "value": 50 }));
        let on = nodes(&json!({ "value": 20 }))[1][2].clone();
        let mut off = on.clone();

        off["disabled"] = json!(true);
        down(&mut window, 40., 2.);
        window.commit(json!([["props", 2, off]]));
        put_in(&mut window, &json!({ "events": ["click", "mouseDown"] }));
        up(&mut window, 40., 2.);
        told(&mut window);
        window.press(40., 2., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);
        window.commit(json!([["props", 2, on]]));
        window.press(250., 250., MouseButton::Left);
        assert_eq!(told(&mut window), [""; 0]);
    }

    #[test]
    fn padding_is_room_for_the_thumb_at_each_end() {
        let mut window = window(&json!({ "value": 100, "style": [{ "d": {
            "size": { "width": "200px", "height": "20px" },
            "background": "#000000",
            "padding": { "left": "20px", "right": "20px" },
        } }] }));

        assert_eq!(
            [178., 183., 195.].map(|x| window.color(x, 10.)),
            [BLUE, BLUE, Some([0, 0, 0])]
        );
        down(&mut window, 60., 2.);
        assert_eq!(changes(&mut window), [r#"{"value":[25]}"#]);
        // On the padding.
        up(&mut window, 60., 2.);
        down(&mut window, 5., 2.);
        assert_eq!(changes(&mut window), [r#"{"value":[0]}"#]);
    }

    #[test]
    fn a_value_past_the_end_or_back_to_front_moves_by_the_next_key() {
        for (value, key, next) in [
            (json!(150), "left", "[99]"),
            (json!(-50), "right", "[1]"),
            (json!([80, 20]), "right", "[21,80]"),
        ] {
            let mut window = window(&json!({ "value": value }));

            window.key("tab");
            window.key(key);
            assert_eq!(changes(&mut window), [format!(r#"{{"value":{next}}}"#)]);
        }

        let read = spoken(&[crate::module], nodes(&json!({ "value": 150 })).into(), 5);
        let focus = read["gpui_focus"].as_str().unwrap();

        assert_eq!(read["nodes"][focus]["aria"]["numeric_value"], 100.0);
    }

    #[test]
    fn an_app_that_stores_less_is_dragged_no_further() {
        let mut window = storing(&json!({ "value": 40 }), "(end) => Math.min(end, 50)");

        down(&mut window, 60., 2.);
        drag(&mut window, 65., 2.);
        drag(&mut window, 160., 2.);
        window.draw();
        assert_eq!(window.color(100., 10.), BLUE);
        drag(&mut window, 80., 2.);
        window.draw();
        assert_eq!(window.color(80., 10.), BLUE);
    }

    #[test]
    fn two_thumbs_in_one_place_go_the_way_they_are_pulled() {
        for (value, by, wanted) in [
            (50, -40., "[30,50]"),
            (50, 40., "[50,70]"),
            (0, 40., "[0,20]"),
            (100, -40., "[80,100]"),
        ] {
            let mut window = window(&json!({ "value": [value, value] }));
            let x = value as f32 * 2.;

            down(&mut window, x, 10.);
            // Across the slider first, which is neither way.
            drag(&mut window, x, 15.);
            drag(&mut window, x + by / 2., 15.);
            drag(&mut window, x + by, 15.);
            assert_eq!(
                changes(&mut window)[1..],
                [format!(r#"{{"value":{wanted}}}"#)]
            );
        }

        let mut window = window(&json!({ "value": [50, 50], "orientation": "vertical" }));

        down(&mut window, 10., 100.);
        drag(&mut window, 10., 110.);
        drag(&mut window, 10., 140.);
        up(&mut window, 10., 140.);
        // The one that was pulled has the keyboard.
        window.key("down");
        assert_eq!(
            changes(&mut window)[1..],
            [r#"{"value":[30,50]}"#, r#"{"value":[29,50]}"#]
        );
    }

    #[test]
    fn one_past_the_end_is_told_of_the_end_it_is_pressed_at() {
        let mut window = window(&json!({ "value": 150 }));

        down(&mut window, 199.9, 2.);
        assert_eq!(changes(&mut window), [r#"{"value":[100]}"#]);
    }

    #[test]
    fn a_key_with_no_steps_goes_to_a_round_number() {
        let mut window = window(&json!({ "value": 0, "max": 1, "step": 0 }));

        window.key("tab");

        for key in ["right", "right", "pageup", "left"] {
            window.key(key);
        }

        assert_eq!(
            changes(&mut window),
            ["0.01", "0.02", "0.12", "0.11"].map(|at| format!(r#"{{"value":[{at}]}}"#))
        );
    }

    #[test]
    fn a_press_on_a_thumb_is_one_on_the_slider_and_not_on_what_that_is_in() {
        let mut window = window(&json!({
            "value": 100,
            "events": ["mouseDown", "release"],
            "style": [{ "d": {
                "size": { "width": "200px", "height": "20px" },
                "padding": { "right": "3px" },
            } }],
        }));

        put_in(
            &mut window,
            &json!({ "dragWindow": true, "events": ["click", "mouseDown"], "style": [{ "d": {
                "size": { "width": "300px", "height": "100px" },
            } }] }),
        );

        let released = r#"release 2 {"value":[100]}"#;

        // The slider is up to 200, its padding from 197, and the thumb from 192 to 202.
        window.press(194., 10., MouseButton::Left);
        assert_eq!(told(&mut window), ["mouseDown 2", "focus 5", released]);
        window.press(199., 10., MouseButton::Left);
        assert_eq!(told(&mut window), ["mouseDown 2", released]);
        window.press(201., 10., MouseButton::Left);
        assert_eq!(told(&mut window), [released]);
    }

    #[test]
    fn a_thumb_hears_the_keys_that_move_it() {
        let mut window = window(&json!({ "value": 50 }));

        window.commit(json!([["props", 5, { "events": ["keyDown"] }]]));
        window.key("tab");
        window.key("right");
        assert_eq!(
            told(&mut window)[..2],
            ["keyDown 5", r#"change 2 {"value":[51]}"#]
        );
    }

    #[test]
    fn a_pointer_that_is_held_still_asks_once() {
        let mut window = storing(&json!({ "value": 20 }), "(end) => Math.min(end, 50)");

        down(&mut window, 40., 10.);

        for _ in 0..3 {
            drag(&mut window, 160., 10.);
        }

        assert_eq!(changes(&mut window), [r#"{"value":[80]}"#]);
    }

    #[test]
    fn of_two_thumbs_over_each_other_the_one_in_front_is_pressed() {
        let mut window = window(&json!({ "value": [48, 52] }));

        // The first is from 91 to 101, and the other from 99 to 109.
        down(&mut window, 100., 10.);
        drag(&mut window, 150., 10.);
        up(&mut window, 150., 10.);
        window.key("right");
        assert_eq!(
            changes(&mut window),
            [r#"{"value":[48,75]}"#, r#"{"value":[48,76]}"#]
        );
    }
}
