//! What a scrolling view needs past the scrolling, which GPUI does itself for `overflow: scroll`:
//! bringing something inside one into view, and telling JavaScript when one moves. Also here,
//! because it is found out in the same place: telling JavaScript the size of a view.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::{Duration, Instant},
};

use gpui::{
    AnyElement, App, Bounds, ContentMask, DispatchPhase, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement, LayoutId, ListState, MouseUpEvent, Pixels, Point, ScrollEvent,
    ScrollHandle, Size, TouchPhase, Window, WindowId, point, px,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    rows::{Drawn, Rows},
    tree::{Ask, Node, ROOT},
    view::asked,
};

/// What the host keeps, from frame to frame, for a view that scrolls.
#[derive(Clone, Default)]
pub struct Scroll {
    /// Where the view is. A `<List>` says so itself: see [`Scroll::offset`].
    pub handle: ScrollHandle,
    /// The rows of a list.
    pub rows: Option<Rc<Rows>>,
    /// The axes it scrolls along, as it was last built.
    pub axes: Rc<Cell<Point<bool>>>,
    /// Where the view was when JavaScript was last told.
    told: Rc<Cell<Point<Pixels>>>,
}

impl Scroll {
    /// What to keep for a node.
    pub fn of(node: Option<&Node>) -> Self {
        let handle = ScrollHandle::new();
        let rows = node.and_then(|node| Rows::of(node, &handle));

        Self {
            axes: Rc::new(Cell::new(point(false, rows.is_some()))),
            rows,
            handle,
            ..Self::default()
        }
    }

    fn list(&self) -> Option<&ListState> {
        self.rows.as_ref()?.list()
    }

    /// How far its content has been moved: below zero, as GPUI has it.
    pub fn offset(&self) -> Point<Pixels> {
        self.list().map_or_else(
            || self.handle.offset(),
            ListState::scroll_px_offset_for_scrollbar,
        )
    }

    /// The furthest it can go, above zero.
    pub fn max(&self) -> Point<Pixels> {
        self.list().map_or_else(
            || self.handle.max_offset(),
            ListState::max_offset_for_scrollbar,
        )
    }

    /// Where in the window what shows of it is.
    pub fn view(&self) -> Bounds<Pixels> {
        self.list()
            .map_or_else(|| self.handle.bounds(), ListState::viewport_bounds)
    }

    /// Puts the view at an offset. GPUI keeps it inside the content.
    pub fn go(&self, to: Point<Pixels>) {
        if let Some(rows) = &self.rows {
            rows.moved();
        }

        match self.list() {
            Some(list) => list.set_offset_from_scrollbar(to),
            None => self.handle.set_offset(to),
        }
    }

    /// The thumb of a scrollbar is being dragged, or has been let go. What rows are measured to
    /// be on the way does not change how long a list is until then, or the thumb would go from
    /// the pointer.
    pub fn held(&self, held: bool) {
        match self.list() {
            Some(list) if held => list.scrollbar_drag_started(),
            Some(list) => list.scrollbar_drag_ended(),
            None => {}
        }
    }

    /// Where the view is. The wheel takes it past its end until it is next laid out, so this is
    /// kept inside the content as it was last laid out.
    pub fn at(&self) -> Point<Pixels> {
        let (max, at) = (self.max(), self.offset());

        point(at.x.clamp(-max.x, px(0.)), at.y.clamp(-max.y, px(0.)))
    }

    /// Moves the view so that what is at `target` shows in it, and gives where that is then.
    pub fn reveal(&self, mut target: Bounds<Pixels>) -> Bounds<Pixels> {
        let before = self.at();

        self.go(before + toward(target, self.axes.get(), self.view()));
        target.origin += self.at() - before;
        target
    }

    /// Tells JavaScript where the view is, there and then, if it has moved since it was last
    /// told. JavaScript answers before the frame is built, so what it renders for the new place
    /// is in the same frame as the move. Not for use while a frame is being built.
    pub fn tell(&self, id: u32, listens: bool, cx: &mut App) {
        let at = self.at();
        let rows = self.rows.as_ref().and_then(|rows| rows.ahead(id));
        let moved = (self.told.replace(at) != at && listens).then(|| self.moved(id, at));
        let events: Vec<_> = rows.into_iter().chain(moved).collect();

        if !events.is_empty() {
            emit(cx, "event", events.into());
        }
    }

    fn moved(&self, id: u32, at: Point<Pixels>) -> Json {
        let max = self.max();

        json!({
            "id": id,
            "type": "scroll",
            "x": f32::from(-at.x),
            "y": f32::from(-at.y),
            "maxX": f32::from(max.x),
            "maxY": f32::from(max.y),
        })
    }
}

/// What a frame knows of a view that scrolls.
pub struct Scroller {
    pub scroll: Scroll,
    /// The axes it scrolls along.
    pub axes: Point<bool>,
    /// Whether it scrolls one way and takes a swipe the other way too.
    pub free: bool,
    /// Whether JavaScript listens to it.
    pub listens: bool,
    /// What the rows of a list are drawn with.
    pub rows: Option<Drawn>,
}

/// The size JavaScript was last told a view has, kept from frame to frame.
pub type Laid = Rc<Cell<Option<Size<Pixels>>>>;

/// A scrolling view as what is inside it sees it, the axes it scrolls along and where it is in
/// the window.
type Around = (Scroll, Point<bool>, Bounds<Pixels>);

thread_local! {
    /// The scrolling views around the element being laid out, outermost first.
    static AROUND: RefCell<Vec<Around>> = const { RefCell::new(Vec::new()) };
    /// The window in which Tab has moved the keyboard, until that window is next built: what
    /// the keyboard moved to is brought into view. A press that moves it leaves the views be.
    static FOLLOW: Cell<Option<WindowId>> = const { Cell::new(None) };
    /// The scroll gesture under way, and when a wheel event was last heard.
    static GESTURE: Cell<Gesture> = Cell::default();
    static HEARD: Cell<Option<Instant>> = const { Cell::new(None) };
    /// The view that the first pixels of the swipe under way have moved, and where it was.
    static MOVED: RefCell<Option<(u32, Scroll, Point<Pixels>)>> = const { RefCell::new(None) };
    /// Whether something in the window has kept the last wheel event from the window.
    static KEPT: Cell<bool> = const { Cell::new(false) };
    /// Whether what is laid out now is not where it says, as it is a row nobody sees. What is in
    /// it and is to come into view does so in the next frame, once the list has gone to the row.
    static UNSEEN: Cell<bool> = const { Cell::new(false) };
    /// What a frame has found to tell JavaScript once it is built.
    static LATER: RefCell<Vec<Json>> = const { RefCell::new(Vec::new()) };
}

/// Tells JavaScript after the frame, because it may answer with a commit, and everything the
/// frame found in one go, so that React renders once for all of it.
fn later(cx: &mut App, event: Json) {
    let first = LATER.with_borrow_mut(|events| {
        events.push(event);
        events.len() == 1
    });

    if first {
        cx.defer(|cx| emit(cx, "event", Json::Array(LATER.take())));
    }
}

/// Which view a scroll gesture belongs to, so that it scrolls that view and no other: a flick
/// that takes a list to its end does not carry on into the page around it.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
struct Gesture {
    holder: Option<u32>,
    /// Whether fingers are on the trackpad.
    touching: bool,
    /// Whether they have gone too little to say which way they go. No view holds the gesture for
    /// longer than one event until then.
    early: bool,
    /// Where the fingers have come to from where they were put down, until that has said which way
    /// they go. Without fingers it is this event alone.
    gone: Point<Pixels>,
}

impl Gesture {
    /// The gesture after a wheel event. A trackpad says when fingers come down, and the view
    /// they then move holds the gesture until they next come down, through the glide after they
    /// lift. A wheel says nothing, so its gesture is over once it has been `idle`.
    fn after(mut self, phase: TouchPhase, precise: bool, idle: bool, by: Point<Pixels>) -> Self {
        let touched = self.touching;

        match phase {
            TouchPhase::Started => {
                self = Self {
                    touching: true,
                    ..Self::default()
                }
            }
            TouchPhase::Ended | TouchPhase::Cancelled => self.touching = false,
            TouchPhase::Moved => {}
        }

        // A wheel turned while the trackpad thinks it is touched is not part of that touch.
        self.touching &= precise;
        self.early = (touched || self.touching) && self.gone.x.abs() + self.gone.y.abs() < SLOP;

        if self.early || idle && !self.touching {
            self.holder = None;
        }

        self.gone = match self.holder {
            _ if self.early && self.touching => self.gone + by,
            Some(_) if self.touching => self.gone,
            // While there is nothing that the fingers can move, they may turn to another way.
            _ => by,
        };

        self
    }

    /// Whether what was at `from` and is at `to` has moved the way the gesture goes, which may be
    /// as much across as down.
    fn along(&self, from: Point<Pixels>, to: Point<Pixels>) -> bool {
        let (x, y) = (self.gone.x.abs(), self.gone.y.abs());

        x >= y && from.x != to.x || y >= x && from.y != to.y
    }
}

/// How far fingers go before that says which way they go.
const SLOP: Pixels = px(8.);

/// How long after its last event a gesture with no fingers down is over.
const IDLE: Duration = Duration::from_millis(150);

/// Follows the gesture a wheel event is part of. The window calls this once for each event,
/// before any view hears it.
pub fn gesture(event: &ScrollEvent) {
    let idle = HEARD
        .replace(Some(Instant::now()))
        .is_none_or(|heard| heard.elapsed() > IDLE);

    // What a package draws holds the gesture it was scrolled by too: no view is the root.
    if KEPT.replace(true) && holder().is_none() {
        hold(ROOT);
    }

    let gesture = GESTURE.get().after(
        event.touch_phase,
        event.delta.precise(),
        idle,
        event.delta.pixel_delta(px(1.)),
    );

    GESTURE.set(gesture);

    if event.touch_phase == TouchPhase::Started || !gesture.early {
        MOVED.take();
    }
}

/// The window calls this once for each wheel event too, after everything in it, if nothing there
/// has kept the event for itself.
pub fn passed() {
    KEPT.set(false);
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

/// Notes that the first pixels of a swipe have moved a view from where it was. The one they moved
/// before goes back if that was not the way they go: a list would no longer stay at its end.
fn lead(id: u32, scroll: &Scroll, was: Point<Pixels>) {
    MOVED.with_borrow_mut(|moved| {
        if moved.as_ref().is_some_and(|(last, ..)| *last == id) {
            return;
        }

        if let Some((_, last, from)) = moved.replace((id, scroll.clone(), was))
            && !GESTURE.get().along(from, last.at())
        {
            last.go(from);
        }
    });
}

/// Has what the keyboard has just been moved to in this window brought into view.
pub fn follow(window: &Window) {
    FOLLOW.set(Some(window.window_handle().window_id()));
}

/// Whether the keyboard has been moved in this window, by a key or a ref, since it was last built.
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
/// `scroll` is for a view that scrolls, `reveal` brings the element into view, and `laid` is for
/// a view whose size JavaScript listens to.
pub fn wrap(
    inner: AnyElement,
    id: u32,
    scroll: Option<Scroller>,
    reveal: bool,
    laid: Option<Laid>,
) -> AnyElement {
    if scroll.is_none() && !reveal && laid.is_none() {
        return inner;
    }

    Scrolled {
        inner,
        id,
        scroll,
        reveal,
        laid,
    }
    .into_any_element()
}

/// Lays out as the element inside it, so it is given that element's bounds.
struct Scrolled {
    inner: AnyElement,
    id: u32,
    scroll: Option<Scroller>,
    reveal: bool,
    laid: Option<Laid>,
}

/// What laying out a [`Scrolled`] leaves for painting it.
#[derive(Default)]
struct Placed {
    /// The rows of a list that are drawn where nobody sees them, each with whether it comes
    /// before those that show.
    unseen: Vec<(bool, AnyElement)>,
    /// Whether one of those has just been given the keyboard. The list goes to it, and what is in
    /// it comes into view in the next frame, where it is in its place.
    away: bool,
}

/// Paints the rows of a list that come before those that show, or those after, out of sight. GPUI
/// takes the stops of Tab in the order they are painted in.
fn paint_unseen(rows: &mut [(bool, AnyElement)], first: bool, window: &mut Window, cx: &mut App) {
    window.with_content_mask(Some(ContentMask::default()), |window| {
        for (before, row) in rows {
            if *before == first {
                row.paint(window, cx);
            }
        }
    });
}

impl Element for Scrolled {
    type RequestLayoutState = ();
    type PrepaintState = Placed;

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
    ) -> Placed {
        if self.reveal && !UNSEEN.get() {
            reveal(bounds, window);
            asked(
                &cx.global::<HostHandle>().0.state.borrow(),
                self.id,
                Ask::Show,
            );
        }

        // Its size is known a frame after whatever changed it, as it is in a browser.
        if let Some(laid) = &self.laid
            && laid.replace(Some(bounds.size)) != Some(bounds.size)
        {
            later(
                cx,
                json!({
                    "id": self.id,
                    "type": "layout",
                    "width": f32::from(bounds.size.width),
                    "height": f32::from(bounds.size.height),
                }),
            );
        }

        let Some(Scroller {
            scroll,
            axes,
            listens,
            rows,
            ..
        }) = &self.scroll
        else {
            self.inner.prepaint(window, cx);

            return Placed::default();
        };

        let kept = &scroll.rows;

        if let Some(rows) = kept {
            rows.begin();
        }

        AROUND.with_borrow_mut(|around| around.push((scroll.clone(), *axes, bounds)));
        self.inner.prepaint(window, cx);
        AROUND.with_borrow_mut(Vec::pop);

        let away = following(window) && kept.as_ref().is_some_and(|rows| rows.away());

        if let Some(event) = kept
            .as_ref()
            .and_then(|rows| rows.laid(self.id, bounds, away, window))
        {
            later(cx, event);
        }

        let unseen = rows.as_ref().map_or_else(Vec::new, |rows| {
            let around = UNSEEN.replace(true);
            let mask = Some(ContentMask::default());
            let unseen = window.with_content_mask(mask, |window| rows.beyond(bounds, window, cx));

            UNSEEN.set(around);
            unseen
        });

        // GPUI has now kept the view inside its content, so this is where it is painted. The
        // wheel and a scrollbar have told JavaScript already. This is for what put the view
        // somewhere else: a ref, its content shrinking, or something brought into view.
        let offset = scroll.offset();

        if scroll.told.replace(offset) != offset && *listens {
            later(cx, scroll.moved(self.id, offset));
        }

        Placed { unseen, away }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        (): &mut (),
        placed: &mut Placed,
        window: &mut Window,
        cx: &mut App,
    ) {
        // GPUI gives the wheel to every scrolling view under the pointer, and each moves. This is
        // heard after this view has moved and before the views around it are told. The first
        // view that moves the way a gesture goes holds it: the wheel goes no further out, and a
        // view that does not hold the gesture is put back where it was.
        if let Some(scroller) = &self.scroll {
            let (id, scroll, listens) = (self.id, scroller.scroll.clone(), scroller.listens);
            let free = scroller.free;
            let before = Cell::new(Point::default());

            window.on_mouse_event(move |event: &ScrollEvent, phase, _, cx| {
                let moved = scroll.at();

                if phase == DispatchPhase::Capture {
                    before.set(moved);

                    return;
                }

                let (was, mut at) = (before.get(), moved);

                // GPUI moves a view that scrolls one way by the wheel's other way too.
                if !free {
                    let by = event.delta.pixel_delta(px(1.));

                    if by.x == px(0.) {
                        at.x = was.x;
                    }
                    if by.y == px(0.) {
                        at.y = was.y;
                    }
                }

                let gesture = GESTURE.get();
                let holds = gesture.holder.map_or_else(
                    || at != was && (free || gesture.along(was, at)),
                    |holder| holder == id,
                );

                if !holds {
                    if gesture.holder.is_some() || moved != was {
                        scroll.go(was);
                    }

                    return;
                }

                if gesture.early {
                    lead(id, &scroll, was);
                }

                hold(id);
                cx.stop_propagation();

                if moved != at {
                    scroll.go(at);
                }

                if at != was {
                    if let Some(rows) = &scroll.rows {
                        rows.moved();
                    }
                    scroll.tell(id, listens, cx);
                }
            });
        }

        // Whatever scrollbar has hold of a list may be gone before the button comes up.
        if let Some(list) = self
            .scroll
            .as_ref()
            .and_then(|scroller| scroller.scroll.list())
        {
            let list = list.clone();

            window.on_mouse_event(move |_: &MouseUpEvent, _, _, _| list.scrollbar_drag_ended());
        }

        if placed.away {
            follow(window);
        }

        paint_unseen(&mut placed.unseen, true, window, cx);
        self.inner.paint(window, cx);
        paint_unseen(&mut placed.unseen, false, window, cx);
    }
}

/// How far a view that scrolls is to move for what is at `target` to show in it.
fn toward(target: Bounds<Pixels>, axes: Point<bool>, view: Bounds<Pixels>) -> Point<Pixels> {
    let mut by = Point::default();

    if axes.x {
        by.x = shift(target.left(), target.right(), view.left(), view.right());
    }

    if axes.y {
        by.y = shift(target.top(), target.bottom(), view.top(), view.bottom());
    }

    by
}

/// Moves the scrolling views around what is at `target` so that it shows, the nearest first.
fn reveal(mut target: Bounds<Pixels>, window: &mut Window) {
    AROUND.with_borrow(|around| {
        for (scroll, axes, view) in around.iter().rev() {
            let by = toward(target, *axes, *view);

            // ponytail: a view that cannot go this far stops short when it is next laid out, and
            // the views around it are not told. They move as if it had.
            if scroll.list().is_some() {
                let scroll = scroll.clone();

                // GPUI has a list to itself while it lays out its rows. Asked for its own way to
                // do this, it lays them out again in the same frame, and panics at the second
                // node of a row that a screen reader is told of.
                window.on_next_frame(move |_, _| scroll.go(scroll.offset() + by));
            } else {
                scroll.handle.set_offset(scroll.handle.offset() + by);
            }

            target.origin += by;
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
            gone: point(px(0.), SLOP),
            ..Gesture::default()
        };
        let after = |held: Gesture, phase, precise, idle| {
            held.after(phase, precise, idle, Point::default())
        };

        // Fingers down, however long they rest, and the glide after they lift.
        assert_eq!(after(held(true), Moved, true, true).holder, Some(1));
        assert_eq!(after(held(true), Ended, true, false).holder, Some(1));
        assert_eq!(after(held(false), Moved, true, false).holder, Some(1));
        // Over once the glide has stopped, or fingers come down again.
        assert_eq!(after(held(false), Moved, true, true).holder, None);
        assert_eq!(after(held(false), Started, true, false).holder, None);
        // A wheel has only the pause.
        assert_eq!(after(held(false), Moved, false, false).holder, Some(1));
        assert_eq!(after(held(true), Moved, false, true).holder, None);

        // A long swipe that nothing could move by can still turn to another way.
        let stuck = Gesture {
            holder: None,
            ..held(true)
        };
        let turned = stuck.after(Moved, true, false, point(px(5.), px(0.)));

        assert!(turned.along(Point::default(), point(px(1.), px(0.))));
    }
}
