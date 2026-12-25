//! What a scrolling view needs past the scrolling, which GPUI does itself for `overflow: scroll`:
//! the thumb that shows where the view is, bringing something inside one into view, moving it
//! over a few frames, resting it on a snap offset, and telling JavaScript when one moves. Also
//! here, because it is found out in the same place: telling JavaScript the size of a view.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::{Duration, Instant},
};

use gpui::{
    Along, AnyElement, App, Axis, Bounds, ContentMask, DispatchPhase, Element, ElementId,
    GlobalElementId, Hitbox, HitboxBehavior, InspectorElementId, IntoElement, LayoutId, ListState,
    MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, ScrollEvent,
    ScrollHandle, Size, TouchPhase, Window, WindowAppearance, WindowId, fill, hsla, point, px,
    size,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    rows::{Drawn, Rows},
    tree::{Ask, Node, ROOT},
    view::asked,
};

/// How thick a thumb is, how far it stays from the view's edges, and the least it is long.
const THICK: Pixels = px(6.);
const INSET: Pixels = px(2.);
const SHORTEST: Pixels = px(24.);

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
    /// The thumb being dragged: its axis, then where the pointer and the view were on that axis
    /// when the drag began.
    drag: Rc<Cell<Option<(Axis, Pixels, Pixels)>>>,
    /// A move over a few frames that is under way: where from, where to and when it began.
    glide: Rc<Cell<Option<Glide>>>,
    /// How many wheel events have moved the view, so that a pause after one can be told.
    wheeled: Rc<Cell<u64>>,
    /// `snapToOffsets`: where it comes to rest, along the axis it scrolls. They are kept here
    /// and not with the frame that heard the wheel, since by the time the view comes to rest
    /// JavaScript may have measured what the wheel brought into view and moved them.
    pub snaps: Rc<RefCell<Vec<f32>>>,
}

type Glide = (Point<Pixels>, Point<Pixels>, Instant);

/// How long a move over a few frames takes.
const GLIDE: Duration = Duration::from_millis(250);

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

    fn set(&self, to: Point<Pixels>) {
        if let Some(rows) = &self.rows {
            rows.moved();
        }

        match self.list() {
            Some(list) => list.set_offset_from_scrollbar(to),
            None => self.handle.set_offset(to),
        }
    }

    /// A thumb is being dragged, or has been let go. What rows are measured to be on the way
    /// does not change how long a list is until then, or the thumb would go from the pointer.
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

    /// Puts the view at an offset, or sets it off towards one. GPUI keeps it inside the content.
    pub fn go(&self, to: Point<Pixels>, animated: bool) {
        if animated {
            self.glide.set(Some((self.offset(), to, Instant::now())));
        } else {
            self.glide.set(None);
            self.set(to);
        }
    }

    /// Moves the view by a distance, and a move under way with it: what it was heading for is
    /// as far from where it is as before.
    pub fn shift(&self, by: Point<Pixels>) {
        self.set(self.offset() + by);

        if let Some((from, to, began)) = self.glide.get() {
            self.glide.set(Some((from + by, to + by, began)));
        }
    }

    /// Moves the view so that what is at `target` shows in it, and gives where that is then.
    pub fn reveal(&self, mut target: Bounds<Pixels>) -> Bounds<Pixels> {
        let before = self.at();

        self.go(before + toward(target, self.axes.get(), self.view()), false);
        target.origin += self.at() - before;
        target
    }

    /// Takes a move under way as far as it has got by now. It says when the move began if that
    /// is all of it, and leaves the move in place: JavaScript is told of this last step as one
    /// of the move's, and then that the move is over.
    fn step(&self) -> Option<Instant> {
        let (from, to, began) = self.glide.get()?;
        let max = self.max();
        let to = point(to.x.clamp(-max.x, px(0.)), to.y.clamp(-max.y, px(0.)));
        let done = (began.elapsed().as_secs_f32() / GLIDE.as_secs_f32()).min(1.);
        // Fast away and slow to arrive.
        let eased = 1. - (1. - done).powi(3);

        self.set(point(
            from.x + (to.x - from.x) * eased,
            from.y + (to.y - from.y) * eased,
        ));

        (done >= 1.).then_some(began)
    }

    /// Sets the view off towards the snap offset nearest to where it is.
    pub fn settle(&self, axis: Axis) {
        let at = -f32::from(self.at().along(axis));
        let max = f32::from(self.max().along(axis));

        if let Some(to) = nearest(&self.snaps.borrow(), at, max).filter(|to| (to - at).abs() > 0.5)
        {
            self.go(self.offset().apply_along(axis, |_| px(-to)), true);
        }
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
            "animated": self.glide.get().is_some(),
            "x": f32::from(-at.x),
            "y": f32::from(-at.y),
            "maxX": f32::from(max.x),
            "maxY": f32::from(max.y),
        })
    }
}

/// The snap offset nearest to `at`. A view that snaps can always rest at its start and at its
/// end, `max`, or the content before the first offset and after the last would be out of reach.
fn nearest(snaps: &[f32], at: f32, max: f32) -> Option<f32> {
    if snaps.is_empty() {
        return None;
    }

    snaps
        .iter()
        .copied()
        .chain([0., max])
        .min_by(|a, b| (a - at).abs().total_cmp(&(b - at).abs()))
}

/// What a frame knows of a view that scrolls.
pub struct Scroller {
    pub scroll: Scroll,
    /// The axes it scrolls along.
    pub axes: Point<bool>,
    /// Whether it draws its thumbs.
    pub bars: bool,
    /// Whether JavaScript listens to it.
    pub listens: bool,
    /// What the rows of a list are drawn with.
    pub rows: Option<Drawn>,
}

impl Scroller {
    /// The axis its snap offsets are along.
    fn axis(&self) -> Axis {
        if self.axes.y {
            Axis::Vertical
        } else {
            Axis::Horizontal
        }
    }
}

/// The size JavaScript was last told a view has, kept from frame to frame.
pub type Laid = Rc<Cell<Option<Size<Pixels>>>>;

/// A scrolling view as what is inside it sees it: its handle, the axes it scrolls along and
/// where it is in the window. A `<List>` has no handle, and is asked in GPUI's own way.
type Around = (Option<ScrollHandle>, Point<bool>, Bounds<Pixels>);

thread_local! {
    /// The scrolling views around the element being laid out, outermost first.
    static AROUND: RefCell<Vec<Around>> = const { RefCell::new(Vec::new()) };
    /// The window in which Tab has moved the keyboard, until that window is next built: what
    /// the keyboard moved to is brought into view. A press that moves it leaves the views be.
    static FOLLOW: Cell<Option<WindowId>> = const { Cell::new(None) };
    /// The scroll gesture under way, and when a wheel event was last heard.
    static GESTURE: Cell<Gesture> = const { Cell::new(Gesture { holder: None, touching: false }) };
    static HEARD: Cell<Option<Instant>> = const { Cell::new(None) };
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

    // What a package draws holds the gesture it was scrolled by too: no view is the root.
    if KEPT.replace(true) && holder().is_none() {
        hold(ROOT);
    }

    GESTURE.set(
        GESTURE
            .get()
            .after(event.touch_phase, event.delta.precise(), idle),
    );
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
/// `scroll` is for a view that scrolls, `reveal` brings the element into view, `laid` is for
/// a view whose size JavaScript listens to, and `sized` for one whose size only the host wants.
pub fn wrap(
    inner: AnyElement,
    id: u32,
    scroll: Option<Scroller>,
    reveal: bool,
    laid: Option<Laid>,
    sized: Option<Laid>,
) -> AnyElement {
    if scroll.is_none() && !reveal && laid.is_none() && sized.is_none() {
        return inner;
    }

    Scrolled {
        inner,
        id,
        scroll,
        reveal,
        laid,
        sized,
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
    sized: Option<Laid>,
}

/// What laying out a [`Scrolled`] leaves for painting it.
#[derive(Default)]
struct Placed {
    /// Where a view with thumbs is, to tell whether something in front of it has the pointer.
    hitbox: Option<Hitbox>,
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

        if let Some(sized) = &self.sized {
            sized.set(Some(bounds.size));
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
            bars,
            rows,
        }) = &self.scroll
        else {
            self.inner.prepaint(window, cx);

            return Placed::default();
        };

        let kept = &scroll.rows;

        if let Some(rows) = kept {
            rows.begin();
        }

        let handle = scroll.list().is_none().then(|| scroll.handle.clone());

        AROUND.with_borrow_mut(|around| around.push((handle, *axes, bounds)));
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

        // In front of what is inside the view, and behind whatever is painted over it.
        let hitbox = bars.then(|| window.insert_hitbox(bounds, HitboxBehavior::Normal));

        // GPUI has now kept the view inside its content, so this is where it is painted. The
        // wheel, the thumb and a move under way have told JavaScript already. This is for what
        // put the view somewhere else: its content shrinking, or something brought into view.
        let offset = scroll.offset();

        if scroll.told.replace(offset) != offset && *listens {
            later(cx, scroll.moved(self.id, offset));
        }

        // A move under way goes on before the next frame is built, where JavaScript can be told
        // and answer in time for that frame.
        if scroll.glide.get().is_some() {
            let (scroll, id, listens) = (scroll.clone(), self.id, *listens);

            window.on_next_frame(move |window, cx| {
                let ended = scroll.step();

                scroll.tell(id, listens, cx);

                // The move is over, unless JavaScript answered its last step with another.
                // JavaScript is told so, where the view stopped, even if it never moved.
                if ended.is_some() && scroll.glide.get().map(|glide| glide.2) == ended {
                    scroll.glide.set(None);

                    if listens {
                        emit(cx, "event", scroll.moved(id, scroll.at()));
                    }
                }

                window.refresh();
            });
        }

        Placed {
            hitbox,
            unseen,
            away,
        }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        (): &mut (),
        placed: &mut Placed,
        window: &mut Window,
        cx: &mut App,
    ) {
        // GPUI gives the wheel to every scrolling view under the pointer, and each moves. This is
        // heard after this view has moved and before the views around it are told. The first
        // view a gesture moves holds it: the wheel goes no further out, and a view that does
        // not hold the gesture is put back where it was.
        if let Some(scroller) = &self.scroll {
            let (id, scroll, listens) = (self.id, scroller.scroll.clone(), scroller.listens);
            let axis = scroller.axis();
            let before = Cell::new(Point::default());

            window.on_mouse_event(move |_: &ScrollEvent, phase, _, cx| {
                let at = scroll.at();

                if phase == DispatchPhase::Capture {
                    before.set(at);

                    return;
                }

                match holder() {
                    Some(holder) if holder != id => {
                        scroll.set(before.get());

                        return;
                    }
                    None if at == before.get() => return,
                    _ => {
                        hold(id);
                        cx.stop_propagation();
                    }
                }

                if at != before.get() {
                    // The wheel takes over from a move under way.
                    scroll.glide.set(None);

                    if let Some(rows) = &scroll.rows {
                        rows.moved();
                    }
                    scroll.tell(id, listens, cx);
                }

                if scroll.snaps.borrow().is_empty() {
                    return;
                }

                // ponytail: the view snaps once the gesture has gone quiet, glide and all. Cut
                // the glide short when fingers lift if a paged view should turn on the flick.
                let count = scroll.wheeled.get() + 1;
                let scroll = scroll.clone();
                let pause = cx.background_executor().timer(IDLE);

                scroll.wheeled.set(count);
                cx.spawn(async move |cx| {
                    pause.await;
                    cx.update(|cx| {
                        // Fingers resting on the trackpad are still scrolling.
                        if scroll.wheeled.get() == count && !GESTURE.get().touching {
                            scroll.settle(axis);
                            cx.refresh_windows();
                        }
                    });
                })
                .detach();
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

        let (
            Some(
                scroller @ Scroller {
                    scroll,
                    axes,
                    listens,
                    ..
                },
            ),
            Some(hitbox),
        ) = (&self.scroll, &placed.hitbox)
        else {
            return;
        };
        let (id, listens) = (self.id, *listens);
        let (max, inside) = (scroll.max(), bounds.contains(&window.mouse_position()));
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
            let (scroll, snap) = (scroll.clone(), scroller.axis());

            move |_: &MouseUpEvent, _, window, _| {
                if scroll.drag.take().is_some() {
                    scroll.held(false);
                    scroll.settle(snap);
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
            let along = INSET + travel * (-scroll.offset().along(axis) / range);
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
            // press on the thumb is not also a press on the row under it. A press on something
            // painted over the thumb is not a press on the thumb.
            window.on_mouse_event({
                let (scroll, hitbox) = (scroll.clone(), hitbox.clone());

                move |event: &MouseDownEvent, phase, window, cx| {
                    if phase == DispatchPhase::Bubble
                        && event.button == MouseButton::Left
                        && thumb.contains(&event.position)
                        && hitbox.is_hovered(window)
                    {
                        scroll.drag.set(Some((
                            axis,
                            event.position.along(axis),
                            scroll.offset().along(axis),
                        )));
                        scroll.held(true);
                        cx.stop_propagation();
                    }
                }
            });
            window.on_mouse_event({
                let scroll = scroll.clone();

                move |event: &MouseMoveEvent, phase, window, cx| {
                    let Some((dragged, from, start)) = scroll.drag.get() else {
                        return;
                    };

                    if dragged != axis || phase != DispatchPhase::Bubble || travel <= px(0.) {
                        return;
                    }

                    // The thumb goes its `travel` while the view goes its `range`.
                    let moved = (event.position.along(axis) - from) * (range / travel);
                    let to = (start - moved).clamp(-range, px(0.));

                    scroll.go(scroll.offset().apply_along(axis, |_| to), false);
                    scroll.tell(id, listens, cx);
                    window.refresh();
                }
            });
        }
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
        for (handle, axes, view) in around.iter().rev() {
            let by = toward(target, *axes, *view);

            // ponytail: a view that cannot go this far stops short when it is next laid out, and
            // the views around it are not told. They move as if it had. And of a list inside a row
            // of another, only the inner one moves: GPUI's lists hear one request at a time.
            match handle {
                Some(handle) => handle.set_offset(handle.offset() + by),
                None => window.request_autoscroll(target),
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
    fn snaps_to_the_nearest_offset() {
        assert_eq!(nearest(&[0., 100., 250.], 60., 400.), Some(100.));
        assert_eq!(nearest(&[0., 100., 250.], 180., 400.), Some(250.));
        assert_eq!(nearest(&[0., 100., 250.], -20., 400.), Some(0.));
        // Its start and its end are places to rest too.
        assert_eq!(nearest(&[100., 250.], 30., 400.), Some(0.));
        assert_eq!(nearest(&[100., 250.], 380., 400.), Some(400.));
        assert_eq!(nearest(&[], 60., 400.), None);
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
