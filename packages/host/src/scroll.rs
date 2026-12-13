//! What a scrolling view needs past the scrolling, which GPUI does itself for `overflow: scroll`:
//! the thumb that shows where the view is, bringing something inside one into view, and telling
//! JavaScript when one moves.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::{Duration, Instant},
};

use gpui::{
    Along, AnyElement, App, Axis, Bounds, DispatchPhase, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement, LayoutId, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, Pixels, Point, ScrollEvent, ScrollHandle, TouchPhase, Window, WindowAppearance,
    WindowId, fill, hsla, point, px, size,
};
use serde_json::json;

use crate::host::emit;

/// How thick a thumb is, how far it stays from the view's edges, and the least it is long.
const THICK: Pixels = px(6.);
const INSET: Pixels = px(2.);
const SHORTEST: Pixels = px(24.);

/// What the host keeps, from frame to frame, for a view that scrolls.
#[derive(Clone, Default)]
pub struct Scroll {
    pub handle: ScrollHandle,
    /// Where the view was when JavaScript was last told.
    told: Rc<Cell<Point<Pixels>>>,
    /// The thumb being dragged: its axis, then where the pointer and the view were on that axis
    /// when the drag began.
    drag: Rc<Cell<Option<(Axis, Pixels, Pixels)>>>,
}

/// A scrolling view as what is inside it sees it: its handle, the axes it scrolls along and
/// where it is in the window.
type Around = (ScrollHandle, Point<bool>, Bounds<Pixels>);

thread_local! {
    /// The scrolling views around the element being laid out, outermost first.
    static AROUND: RefCell<Vec<Around>> = const { RefCell::new(Vec::new()) };
    /// The window in which Tab has moved the keyboard, until that window is next built: what
    /// the keyboard moved to is brought into view. A press that moves it leaves the views be.
    static FOLLOW: Cell<Option<WindowId>> = const { Cell::new(None) };
    /// The scroll gesture under way, and when a wheel event was last heard.
    static GESTURE: Cell<Gesture> = const { Cell::new(Gesture { holder: None, touching: false }) };
    static HEARD: Cell<Option<Instant>> = const { Cell::new(None) };
}

/// Which view a scroll gesture belongs to, so that it scrolls that view and no other: a flick
/// that takes a list to its end does not carry on into the page around it.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
struct Gesture {
    holder: Option<u32>,
    /// Whether fingers are on the trackpad.
    touching: bool,
}

impl Gesture {
    /// The gesture after a wheel event. A trackpad says when fingers come down, and the view
    /// they then move first holds the gesture until they next come down, through the glide
    /// after they lift. A wheel says nothing, so its gesture is over once it has been `idle`.
    fn after(mut self, phase: TouchPhase, precise: bool, idle: bool) -> Self {
        match phase {
            TouchPhase::Started => (self.holder, self.touching) = (None, true),
            TouchPhase::Ended | TouchPhase::Cancelled => self.touching = false,
            TouchPhase::Moved => {}
        }

        // A wheel turned while the trackpad thinks it is touched is not part of that touch.
        self.touching &= precise;

        if !self.touching && idle {
            self.holder = None;
        }

        self
    }
}

/// How long after its last event a gesture with no fingers down is over.
const IDLE: Duration = Duration::from_millis(150);

/// Follows the gesture a wheel event is part of. The window calls this once for each event,
/// before any view hears it.
pub fn gesture(event: &ScrollEvent) {
    let idle = HEARD
        .replace(Some(Instant::now()))
        .is_none_or(|heard| heard.elapsed() > IDLE);

    GESTURE.set(
        GESTURE
            .get()
            .after(event.touch_phase, event.delta.precise(), idle),
    );
}

/// The view that holds the gesture, if one has moved in it.
pub fn holder() -> Option<u32> {
    GESTURE.get().holder
}

/// Gives the gesture to the view it has just moved.
pub fn hold(id: u32) {
    GESTURE.set(Gesture {
        holder: Some(id),
        ..GESTURE.get()
    });
}

/// Has what Tab has just moved the keyboard to in this window brought into view.
pub fn follow(window: &Window) {
    FOLLOW.set(Some(window.window_handle().window_id()));
}

/// Whether Tab has moved the keyboard in this window since it was last built.
pub fn following(window: &Window) -> bool {
    FOLLOW.get() == Some(window.window_handle().window_id())
}

/// The window has been built, and what has the keyboard told to come into view.
pub fn followed(window: &Window) {
    if following(window) {
        FOLLOW.set(None);
    }
}

/// An element with what scrolling asks of it, or the element as it was if that is nothing.
/// `scroll` is for a view that scrolls: its state, the axes it scrolls along, whether it draws
/// its thumbs and whether JavaScript listens to it. `reveal` brings the element into view.
pub fn wrap(
    inner: AnyElement,
    id: u32,
    scroll: Option<(Scroll, Point<bool>, bool, bool)>,
    reveal: bool,
) -> AnyElement {
    if scroll.is_none() && !reveal {
        return inner;
    }

    Scrolled {
        inner,
        id,
        scroll,
        reveal,
    }
    .into_any_element()
}

/// Lays out as the element inside it, so it is given that element's bounds.
struct Scrolled {
    inner: AnyElement,
    id: u32,
    scroll: Option<(Scroll, Point<bool>, bool, bool)>,
    reveal: bool,
}

impl Element for Scrolled {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        (self.inner.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        if self.reveal {
            reveal(bounds, window);
        }

        let Some((scroll, axes, _, listens)) = &self.scroll else {
            self.inner.prepaint(window, cx);

            return;
        };

        AROUND.with_borrow_mut(|around| around.push((scroll.handle.clone(), *axes, bounds)));
        self.inner.prepaint(window, cx);
        AROUND.with_borrow_mut(Vec::pop);

        // GPUI has now kept the view inside its content, so this is where it is painted.
        let offset = scroll.handle.offset();

        if scroll.told.replace(offset) != offset && *listens {
            let max = scroll.handle.max_offset();
            let event = json!({
                "id": self.id,
                "type": "scroll",
                "x": f32::from(-offset.x),
                "y": f32::from(-offset.y),
                "maxX": f32::from(max.x),
                "maxY": f32::from(max.y),
            });

            // After the frame: JavaScript may answer with a commit.
            cx.defer(move |cx| emit(cx, "event", event));
        }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        (): &mut (),
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        // GPUI gives the wheel to every scrolling view under the pointer, and each moves. This is
        // heard after this view has moved and before the views around it are told. The first
        // view a gesture moves holds it: the wheel goes no further out, and a view that does
        // not hold the gesture is put back where it was.
        if let Some((scroll, ..)) = &self.scroll {
            let (id, handle) = (self.id, scroll.handle.clone());
            let before = Cell::new(Point::default());

            window.on_mouse_event(move |_: &ScrollEvent, phase, _, cx| {
                // The wheel takes the view past its end until it is next laid out.
                let (max, at) = (handle.max_offset(), handle.offset());
                let at = point(at.x.clamp(-max.x, px(0.)), at.y.clamp(-max.y, px(0.)));

                if phase == DispatchPhase::Capture {
                    before.set(at);

                    return;
                }

                match holder() {
                    Some(holder) if holder != id => handle.set_offset(before.get()),
                    None if at == before.get() => {}
                    _ => {
                        hold(id);
                        cx.stop_propagation();
                    }
                }
            });
        }

        self.inner.paint(window, cx);

        let Some((scroll, axes, true, _)) = &self.scroll else {
            return;
        };
        let (max, inside) = (
            scroll.handle.max_offset(),
            bounds.contains(&window.mouse_position()),
        );
        let color = match window.appearance() {
            WindowAppearance::Dark | WindowAppearance::VibrantDark => hsla(0., 0., 1., 0.4),
            WindowAppearance::Light | WindowAppearance::VibrantLight => hsla(0., 0., 0., 0.4),
        };

        // The thumbs show while the pointer is over the view, so it is painted again when the
        // pointer crosses its edge. A drag ends wherever the button comes up.
        window.on_mouse_event(move |event: &MouseMoveEvent, _, window, _| {
            if bounds.contains(&event.position) != inside {
                window.refresh();
            }
        });
        window.on_mouse_event({
            let drag = scroll.drag.clone();

            move |_: &MouseUpEvent, _, window, _| {
                if drag.take().is_some() {
                    window.refresh();
                }
            }
        });

        for axis in [Axis::Horizontal, Axis::Vertical] {
            let (length, range) = (bounds.size.along(axis), max.along(axis));

            if !axes.along(axis) || range <= px(0.) {
                continue;
            }

            // As long, against the view, as the view is against its content.
            let thumb = (length * (length / (length + range)))
                .max(SHORTEST)
                .min(length - INSET * 2.);
            let travel = length - INSET * 2. - thumb;
            let along = INSET + travel * (-scroll.handle.offset().along(axis) / range);
            let across = bounds.size.along(axis.invert()) - INSET - THICK;
            let thumb = match axis {
                Axis::Horizontal => {
                    Bounds::new(bounds.origin + point(along, across), size(thumb, THICK))
                }
                Axis::Vertical => {
                    Bounds::new(bounds.origin + point(across, along), size(THICK, thumb))
                }
            };

            if inside || matches!(scroll.drag.get(), Some((dragged, ..)) if dragged == axis) {
                window.paint_quad(fill(thumb, color).corner_radii(THICK / 2.));
            }

            // These are heard before anything inside the view, which was painted first, so a
            // press on the thumb is not also a press on the row under it.
            window.on_mouse_event({
                let (handle, drag) = (scroll.handle.clone(), scroll.drag.clone());

                move |event: &MouseDownEvent, phase, _, cx| {
                    if phase == DispatchPhase::Bubble
                        && event.button == MouseButton::Left
                        && thumb.contains(&event.position)
                    {
                        drag.set(Some((
                            axis,
                            event.position.along(axis),
                            handle.offset().along(axis),
                        )));
                        cx.stop_propagation();
                    }
                }
            });
            window.on_mouse_event({
                let (handle, drag) = (scroll.handle.clone(), scroll.drag.clone());

                move |event: &MouseMoveEvent, phase, window, _| {
                    let Some((dragged, from, start)) = drag.get() else {
                        return;
                    };

                    if dragged != axis || phase != DispatchPhase::Bubble || travel <= px(0.) {
                        return;
                    }

                    // The thumb goes its `travel` while the view goes its `range`.
                    let moved = (event.position.along(axis) - from) * (range / travel);
                    let to = (start - moved).clamp(-range, px(0.));

                    handle.set_offset(handle.offset().apply_along(axis, |_| to));
                    window.refresh();
                }
            });
        }
    }
}

/// Moves the scrolling views around what is at `target` so that it shows, the nearest first.
fn reveal(mut target: Bounds<Pixels>, window: &mut Window) {
    AROUND.with_borrow(|around| {
        for (handle, axes, view) in around.iter().rev() {
            let before = handle.offset();
            let mut offset = before;

            if axes.x {
                offset.x += shift(target.left(), target.right(), view.left(), view.right());
            }

            if axes.y {
                offset.y += shift(target.top(), target.bottom(), view.top(), view.bottom());
            }

            // ponytail: a view that cannot go this far stops short when it is next laid out, and
            // the views around it are not told. They move as if it had.
            handle.set_offset(offset);
            target.origin += offset - before;
        }
    });

    // This frame is laid out with the views where they were.
    window.on_next_frame(|window, _| window.refresh());
}

/// How far to move what spans `start..end` so that it is inside `from..to`: nowhere if it is,
/// otherwise the least that shows all of it, or its start if it is too long to fit.
fn shift(start: Pixels, end: Pixels, from: Pixels, to: Pixels) -> Pixels {
    if start < from || end - start > to - from {
        from - start
    } else if end > to {
        to - end
    } else {
        px(0.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shifts_the_least_that_shows_it() {
        let shift = |start, end| f32::from(shift(px(start), px(end), px(100.), px(300.)));

        // Inside: left alone.
        assert_eq!(shift(120., 160.), 0.);
        // Above and below: just into view.
        assert_eq!(shift(60., 100.), 40.);
        assert_eq!(shift(280., 340.), -40.);
        // Too long to fit: its start at the view's start.
        assert_eq!(shift(250., 500.), -150.);
    }

    #[test]
    fn a_gesture_stays_with_its_view() {
        use TouchPhase::{Ended, Moved, Started};

        let held = |touching| Gesture {
            holder: Some(1),
            touching,
        };

        // Fingers down, however long they rest, and the glide after they lift.
        assert_eq!(held(true).after(Moved, true, true), held(true));
        assert_eq!(held(true).after(Ended, true, false), held(false));
        assert_eq!(held(false).after(Moved, true, false), held(false));
        // Over once the glide has stopped, or fingers come down again.
        assert_eq!(held(false).after(Moved, true, true).holder, None);
        assert_eq!(held(false).after(Started, true, false).holder, None);
        // A wheel has only the pause.
        assert_eq!(held(false).after(Moved, false, false), held(false));
        assert_eq!(held(true).after(Moved, false, true).holder, None);
    }
}
