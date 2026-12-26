//! `<List>` and `<UniformList>`: GPUI's own `list` and `uniform_list`. GPUI asks for a row as it
//! lays it out, when no JavaScript can run, so React has made the rows near the view before
//! that. Here GPUI is given those, and JavaScript is told which rows show, so that it makes the
//! next ones in time.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ops::Range,
    rc::Rc,
};

use gpui::{
    AnyElement, App, AvailableSpace, Bounds, FollowMode, InteractiveElement, IntoElement,
    ListAlignment, ListOffset, ListState, ParentElement, Pixels, Role, ScrollHandle,
    ScrollStrategy, StatefulInteractiveElement, Styled, UniformListScrollHandle,
    UniformListScrollState, Window, canvas, div, list, point, prelude::FluentBuilder, px, size,
    uniform_list,
};
use serde_json::{Value as Json, json};

use crate::{
    a11y,
    host::HostHandle,
    scroll::{self, Scroller},
    tree::{Node, State},
    view,
};

/// How many more frames a list goes after a row it was sent to. Rows on the way that were never
/// measured are taken to be as high as was guessed, so the first try can stop short of it.
const TRIES: u8 = 5;

/// GPUI's own state for one of its lists.
enum Kind {
    List(ListState),
    Uniform(UniformListScrollHandle),
}

/// What the host keeps, from frame to frame, for a list, beside where it is.
pub struct Rows {
    kind: Kind,
    /// Whether it begins at its end, and stays there until it is scrolled.
    bottom: bool,
    /// How many rows there were when GPUI was last told, and how many had been put before the
    /// first of them by then.
    count: Cell<usize>,
    before: Cell<i64>,
    follow: Cell<bool>,
    /// How high a row is: in a `<List>` until it is measured, and as measured in the other.
    high: Cell<Pixels>,
    /// The row it was sent to, until that shows.
    sought: Cell<Option<(usize, u8)>>,
    /// The rows that show in the frame being made.
    shown: Cell<Option<(usize, usize)>>,
    /// The row that has the keyboard, itself or by something inside it.
    focused: Cell<Option<usize>>,
    /// The first row as JavaScript was last told before a frame, and all it was told after one.
    top: Cell<Option<usize>>,
    told: RefCell<Json>,
}

fn number(node: &Node, name: &str) -> f64 {
    node.props.get(name).and_then(Json::as_f64).unwrap_or(0.)
}

/// How many rows a list has, if it is one to a screen reader. Each of them is an item then.
pub fn items(node: &Node) -> Option<usize> {
    (node.kind != "view" && a11y::role(node) == Some(Role::List))
        .then(|| number(node, "count") as usize)
}

/// How high a row of a `<List>` is taken to be until it is measured.
fn estimate(node: &Node) -> Pixels {
    px(number(node, "estimatedItemHeight") as f32)
}

impl Rows {
    /// What to keep for a node, if it is a list. `handle` is where one of equal rows is.
    pub fn of(node: &Node, handle: &ScrollHandle) -> Option<Rc<Self>> {
        let bottom = node.props.get("alignment").and_then(Json::as_str) == Some("bottom");
        let kind = match node.kind.as_str() {
            "list" => Kind::List(ListState::new(
                0,
                if bottom {
                    ListAlignment::Bottom
                } else {
                    ListAlignment::Top
                },
                px(number(node, "overdraw") as f32),
            )),
            "uniform-list" => Kind::Uniform(UniformListScrollHandle(Rc::new(RefCell::new(
                UniformListScrollState {
                    base_handle: handle.clone(),
                    ..UniformListScrollState::default()
                },
            )))),
            _ => return None,
        };

        Some(Rc::new(Self {
            kind,
            bottom,
            count: Cell::new(0),
            before: Cell::new(0),
            follow: Cell::new(false),
            high: Cell::default(),
            sought: Cell::new(None),
            shown: Cell::new(None),
            focused: Cell::new(None),
            top: Cell::new(None),
            told: RefCell::default(),
        }))
    }

    /// GPUI's state of a list whose rows are of any height, which says where it is itself.
    pub fn list(&self) -> Option<&ListState> {
        match &self.kind {
            Kind::List(list) => Some(list),
            Kind::Uniform(_) => None,
        }
    }

    /// Tells GPUI what rows there are now. It is told as a frame begins and not with the commit:
    /// until then it goes by the rows it has painted, and so does the wheel.
    pub fn count(&self, node: &Node) {
        let count = number(node, "count") as usize;
        let before = number(node, "before") as i64;
        let added = before - self.before.replace(before);
        let had = self.count.replace(count);

        let list = match &self.kind {
            Kind::List(list) => list,
            // GPUI keeps how far this one is scrolled, which is to other rows once more are
            // before them.
            Kind::Uniform(handle) => {
                let handle = &handle.0.borrow().base_handle;
                let mut offset = handle.offset();

                offset.y -= self.high.get() * added as f32;
                handle.set_offset(offset);
                return;
            }
        };

        self.high.set(estimate(node));

        // GPUI keeps the row at the top where it is when rows come before it, but for a list
        // that nobody has scrolled yet, which stays at its first row.
        if added != 0 && !list.is_following_tail() {
            list.scroll_to(list.logical_scroll_top());
        }

        let empty = had == 0;
        let gone = (-added).clamp(0, had as i64) as usize;
        let come = added.max(0) as usize;

        list.splice(0..gone, come);

        let had = had - gone + come;

        if count != had {
            list.splice(count.min(had)..had, count.saturating_sub(had));
        }

        // GPUI has a list with no rows at its end, where it stays as they come.
        if empty && !self.bottom && !list.is_following_tail() {
            list.scroll_to(ListOffset::default());
        }

        let follow = node.flag("followTail");

        if self.follow.replace(follow) != follow {
            list.set_follow_mode(if follow {
                FollowMode::Tail
            } else {
                FollowMode::Normal
            });
        }
    }

    /// Puts a row at the top, `offset` pixels of it out of sight.
    pub fn go(&self, index: usize, offset: Pixels) {
        self.moved();

        if let Kind::List(list) = &self.kind {
            list.scroll_to(ListOffset {
                item_ix: index,
                // Above the row there would be nothing.
                offset_in_item: offset.max(px(0.)),
            });
        }
    }

    /// Goes to the end.
    pub fn end(&self) {
        self.moved();

        if let Kind::List(list) = &self.kind {
            list.scroll_to_end();
        }
    }

    /// Goes no further after a row it was sent to: something else has moved it.
    pub fn moved(&self) {
        self.sought.set(None);
    }

    /// Brings a row into view: `start`, `center` and `end` say where, and anything else is the
    /// least that shows it. Only a list of equal rows is asked where.
    pub fn show(&self, index: usize, place: &str) {
        let Some(last) = self.count.get().checked_sub(1) else {
            return;
        };
        let index = index.min(last);

        match &self.kind {
            Kind::List(list) => {
                self.sought.set(Some((index, TRIES)));

                if !shows(list, index) {
                    list.scroll_to_reveal_item(index);
                }
            }
            Kind::Uniform(handle) => match place {
                "start" => handle.scroll_to_item_strict(index, ScrollStrategy::Top),
                "center" => handle.scroll_to_item_strict(index, ScrollStrategy::Center),
                "end" => handle.scroll_to_item_strict(index, ScrollStrategy::Bottom),
                _ => handle.scroll_to_item(index, ScrollStrategy::Nearest),
            },
        }
    }

    /// The first row that will show, as far as is known before it is laid out.
    fn first(&self) -> usize {
        // GPUI has a list that is at its end past its last row.
        let last = self.count.get().saturating_sub(self.shown().len());

        last.min(match &self.kind {
            Kind::List(list) => list.logical_scroll_top().item_ix,
            Kind::Uniform(handle) => {
                let (handle, high) = (handle.0.borrow(), self.high.get());

                match handle.deferred_scroll_to_item {
                    Some(to) if to.scroll_strict || !self.shown().contains(&to.item_index) => {
                        to.item_index
                    }
                    _ if high > px(0.) => (-handle.base_handle.offset().y / high) as usize,
                    _ => 0,
                }
            }
        })
    }

    /// What JavaScript is to be told before the next frame, if the first row that will show is
    /// another: it answers with the rows from there on, in time for that frame.
    pub fn ahead(&self, id: u32) -> Option<Json> {
        let first = self.first();

        (self.top.replace(Some(first)) != Some(first)).then(|| {
            json!({
                "id": id,
                "type": "rows",
                "start": first,
                "before": self.before.get(),
                "count": self.count.get(),
            })
        })
    }

    /// A frame is about to be laid out.
    pub fn begin(&self) {
        self.shown.set(None);
    }

    /// A row that shows has been laid out. They come one after another, from the first, and
    /// from the first again when GPUI lays them out anew to bring something into view.
    fn note(&self, index: usize) {
        self.shown.set(match self.shown.get() {
            Some((from, to)) if to == index => Some((from, index + 1)),
            _ => Some((index, index + 1)),
        });
    }

    /// The rows that show, once they have been laid out.
    pub fn shown(&self) -> Range<usize> {
        let (from, to) = self.shown.get().unwrap_or_default();

        from..to
    }

    /// Whether the row that has the keyboard is one that does not show.
    pub fn away(&self) -> bool {
        let shown = self.shown();

        // A list with no height shows none, wherever it goes.
        !shown.is_empty()
            && self
                .focused
                .get()
                .is_some_and(|index| !shown.contains(&index))
    }

    /// The rows have been laid out. Gives what JavaScript is to be told of the frame, if that is
    /// not what it was told of the last one. `follow` is whether to go to the row that has the
    /// keyboard, which does not show.
    pub fn laid(
        &self,
        id: u32,
        bounds: Bounds<Pixels>,
        follow: bool,
        window: &mut Window,
    ) -> Option<Json> {
        let mut again = false;
        let mut tail = false;

        if let Kind::Uniform(handle) = &self.kind
            && let Some(size) = handle.0.borrow().last_item_size
        {
            self.high
                .set(size.contents.height / self.count.get().max(1) as f32);
        }

        if let Kind::List(list) = &self.kind {
            if let Some((index, tries)) = self.sought.get() {
                again = tries > 0 && !shows(list, index);
                self.sought.set(again.then(|| (index, tries - 1)));

                if again {
                    list.scroll_to_reveal_item(index);
                }
            }

            let count = list.item_count();

            // GPUI has a list that is at its end, and stays there, past its last row.
            tail = list.is_following_tail()
                || list.logical_scroll_top().item_ix == count && (count > 0 || self.bottom);

            // GPUI forgets what a row was guessed to be in the first frame and whenever the list
            // changes its width, and never knew it of a new one. A row of no height at all would
            // have one turn of the wheel go past hundreds. It also says this of a list that all
            // fits, which is soon told.
            if list.is_scrolled_to_end().is_none() {
                drop(list.clone().with_uniform_item_height(self.high.get()));
            }
        }

        if let Some(index) = self.focused.get().filter(|_| follow) {
            self.show(index, "nearest");
            again = true;
        }

        // The rows of this frame are not those of the next.
        if again {
            window.on_next_frame(|window, _| window.refresh());

            return self.ahead(id);
        }

        let Range { start, end } = self.shown();
        let told = json!({
            "id": id,
            "type": "rows",
            "start": start,
            "end": end,
            "height": f32::from(bounds.size.height),
            "before": self.before.get(),
            "count": self.count.get(),
            "tail": tail,
            "focused": self.focused.get(),
        });

        self.top.set(Some(start));
        (self.told.replace(told.clone()) != told).then_some(told)
    }
}

/// Whether a row can be seen from its start to its end, or from its start if it is higher than
/// the list. GPUI knows it of the rows it has measured.
fn shows(list: &ListState, index: usize) -> bool {
    let view = list.viewport_bounds();

    list.bounds_for_item(index).is_some_and(|row| {
        let (above, below) = (view.top() - row.top(), row.bottom() - view.bottom());

        above < px(0.5)
            && (below < px(0.5) || row.size.height > view.size.height && above > px(-0.5))
    })
}

/// The rows React has made, by where they are in the list.
fn made(state: &State, node: &Node) -> HashMap<usize, u32> {
    let rows = node.children.iter().filter_map(|&id| {
        let row = state.nodes.get(&id).filter(|row| row.kind == "row")?;

        Some((number(row, "index") as usize, id))
    });

    rows.collect()
}

/// The row of a list that has the keyboard.
fn focused(state: &State, list: u32, window: &Window) -> Option<usize> {
    let focuses = state.focuses.borrow();
    let mut id = *focuses
        .iter()
        .find(|(_, (handle, _))| handle.is_focused(window))?
        .0;

    loop {
        let node = state.nodes.get(&id)?;
        let parent = node.parent?;

        if parent == list {
            return (node.kind == "row").then(|| number(node, "index") as usize);
        }

        id = parent;
    }
}

/// What a row of a list is drawn with.
#[derive(Clone)]
pub struct Drawn {
    rows: Rc<Rows>,
    made: Rc<HashMap<usize, u32>>,
    /// How high to draw a row that has not been made.
    estimate: Pixels,
    /// Whether a screen reader is told of each as an item of the list.
    items: bool,
    width: f32,
}

impl Drawn {
    /// `shows` is whether it is one of the rows that show, if it is laid out in its place.
    fn row(&self, index: usize, shows: bool, window: &mut Window, cx: &mut App) -> AnyElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let rows = self.rows.clone();
        let note = shows.then(|| {
            canvas(move |_, _, _| rows.note(index), |_, (), _, _| ())
                .absolute()
                .size_0()
        });
        let Some(row) = self.made.get(&index) else {
            return div().h(self.estimate).children(note).into_any_element();
        };
        let children: Vec<_> = state
            .nodes
            .get(row)
            .into_iter()
            .flat_map(|row| &row.children)
            .filter_map(|&child| view::build(&state, child, self.width, window, cx))
            .collect();

        div()
            .id(*row as usize)
            .w_full()
            .flex()
            .flex_col()
            // Of equal rows that have no height, as they show nothing yet, GPUI would take all to
            // show at once.
            .when(self.rows.list().is_none(), |row| row.min_h(px(1.)))
            // AccessKit counts from none, and has the size of the set on the list.
            .when(self.items, |row| {
                row.role(Role::ListItem).aria_position_in_set(index)
            })
            .children(children)
            .children(note)
            .into_any_element()
    }

    /// Lays out the rows that do not show and are drawn all the same, for the keyboard: the one
    /// that has it, which would lose it, and the two next to those that show, for Tab to go on
    /// to. Each is given with whether it comes before those.
    pub fn beyond(
        &self,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<(bool, AnyElement)> {
        let shown = self.rows.shown();

        if shown.is_empty() {
            return Vec::new();
        }

        let mut beyond: Vec<_> = [
            shown.start.checked_sub(1),
            Some(shown.end),
            self.rows.focused.get(),
        ]
        .into_iter()
        .flatten()
        .filter(|index| !shown.contains(index) && self.made.contains_key(index))
        .collect();

        beyond.sort_unstable();
        beyond.dedup();

        let space = size(
            AvailableSpace::Definite(bounds.size.width),
            AvailableSpace::MinContent,
        );
        let lay = |index| {
            let before = index < shown.start;
            let mut row = self.row(index, false, window, cx);
            let height = row.layout_as_root(space, window, cx).height;
            let top = if before {
                bounds.top() - height
            } else {
                bounds.bottom()
            };

            row.prepaint_at(point(bounds.left(), top), window, cx);

            (before, row)
        };

        beyond.into_iter().map(lay).collect()
    }
}

/// The rows of a list, which fill the box its node is.
pub fn draw(
    state: &State,
    id: u32,
    node: &Node,
    width: f32,
    window: &Window,
) -> Option<AnyElement> {
    let scroll = state.scroll(id);
    let rows = scroll.rows.clone()?;
    let made = Rc::new(made(state, node));
    let drawn = Drawn {
        rows: rows.clone(),
        made: made.clone(),
        estimate: estimate(node),
        items: items(node).is_some(),
        width,
    };

    rows.count(node);
    rows.focused.set(focused(state, id, window));

    let beyond = drawn.clone();
    let element = match &rows.kind {
        Kind::List(state) => {
            state.set_item_measurement_readiness(move |index, _| made.contains_key(&index));

            list(state.clone(), move |index, window, cx| {
                drawn.row(index, true, window, cx)
            })
            .flex_1()
            .min_h_0()
            .w_full()
            .into_any_element()
        }
        Kind::Uniform(handle) => {
            // It is one of these that GPUI measures: a row that has not been made has no height.
            let measured = made.keys().min().copied();

            uniform_list(
                ("rows", id),
                // Without one there is nothing to measure, and all the rows would show at once.
                measured.map_or(0, |_| rows.count.get()),
                move |range, window, cx| {
                    range
                        .map(|index| drawn.row(index, true, window, cx))
                        .collect::<Vec<_>>()
                },
            )
            .track_scroll(handle)
            .with_width_from_item(measured)
            .flex_1()
            .min_h_0()
            .w_full()
            .into_any_element()
        }
    };
    let scroller = Scroller {
        scroll,
        axes: point(false, true),
        free: false,
        listens: node.hears("scroll"),
        rows: Some(beyond),
    };

    Some(scroll::wrap(element, id, Some(scroller), false, None))
}

#[cfg(test)]
mod tests {
    use gpui::{MouseButton, ScrollDelta, ScrollEvent, TouchPhase};

    use super::*;
    use crate::harness::{Harness, WINDOW, at, frame, spoken, spoken_after};

    const LIST: u32 = 2;

    /// Its id is that of its list with its index in it.
    fn row(index: usize) -> u32 {
        1000 + index as u32 * 2
    }

    /// Rows of a list, each of a colour that says which it is, and one that can be clicked.
    fn rows(range: Range<usize>, height: f32) -> Vec<Json> {
        range
            .flat_map(|index| {
                let (row, view) = (row(index), row(index) + 1);
                let color = format!("#{:06x}", index * 16 + 8);

                [
                    json!(["create", row, "row"]),
                    json!(["props", row, { "index": index }]),
                    json!(["create", view, "view"]),
                    json!(["props", view, {
                        "aria-label": index.to_string(),
                        "events": ["click", "focus"],
                        "focusable": true,
                        "style": [{ "d": {
                            "size": { "height": format!("{height}px") },
                            "background": color,
                        } }],
                    }]),
                    json!(["append", row, view]),
                    json!(["append", LIST, row]),
                ]
            })
            .collect()
    }

    fn list(kind: &str, props: &Json) -> Vec<Json> {
        let mut all = json!({
            "count": 1000,
            "estimatedItemHeight": 20,
            "overdraw": 100,
            "events": ["rows"],
            "style": [{ "d": { "size": { "width": "100px", "height": "100px" } } }],
        });

        all.as_object_mut()
            .unwrap()
            .extend(props.as_object().unwrap().clone());

        vec![
            json!(["create", LIST, kind]),
            json!(["props", LIST, all]),
            json!(["append", WINDOW, LIST]),
        ]
    }

    /// A window of a hundred pixels with a list in it that has these rows made.
    fn window(kind: &str, props: &Json, made: Range<usize>, height: f32) -> Harness {
        let mut window = Harness::new(100., 100.);

        window.commit([list(kind, props), rows(made, height)].concat().into());
        window.draw();
        window
    }

    /// The row at a place in the window. Nothing where there is none, or no way to draw it.
    fn seen(window: &mut Harness, y: f32) -> Option<usize> {
        let [r, g, b] = window.color(50., y)?;

        ([r, g, b] != [255; 3])
            .then(|| (usize::from(r) << 16 | usize::from(g) << 8 | usize::from(b)) / 16)
    }

    /// Which rows JavaScript was told of: before a frame the first, and after one all that show.
    fn told(window: &mut Harness) -> Vec<String> {
        let tell = |event: &Json| match event["end"].as_u64() {
            Some(end) => format!("{}..{end}", event["start"]),
            None => format!("{}", event["start"]),
        };

        window
            .heard()
            .iter()
            .filter(|event| event["type"] == "rows")
            .map(tell)
            .collect()
    }

    fn wheel(window: &mut Harness, y: f32) {
        window.input(ScrollEvent {
            position: at(50., 50.),
            delta: ScrollDelta::Pixels(at(0., -y)),
            ..ScrollEvent::default()
        });
    }

    /// Whether there is a way to draw off the screen here.
    fn drawn(window: &mut Harness) -> bool {
        window.color(1., 1.).is_some()
    }

    #[test]
    fn a_list_shows_its_rows_and_says_which_before_the_frame_and_after_it() {
        for kind in ["list", "uniform-list"] {
            let mut window = window(kind, &json!({}), 0..40, 20.);

            assert_eq!(told(&mut window), ["0..5"], "{kind}");
            wheel(&mut window, 50.);
            assert_eq!(told(&mut window), ["2", "2..8"], "{kind}");

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 5.), Some(2), "{kind}");
                assert_eq!(seen(&mut window, 15.), Some(3), "{kind}");
            }

            window.press(50., 15., MouseButton::Left);

            let heard = window.heard();

            assert_eq!(heard.last().unwrap()["id"], row(3) + 1, "{heard:?}");
        }
    }

    #[test]
    fn rows_are_as_high_as_they_are_and_a_turn_of_the_wheel_goes_as_far_as_it_says() {
        let mut window = window("list", &json!({}), 0..40, 40.);

        assert_eq!(told(&mut window), ["0..3"]);
        wheel(&mut window, 60.);
        assert_eq!(told(&mut window), ["1", "1..4"]);
        // Past all that has been measured, over rows that are taken to be twenty high.
        wheel(&mut window, 10_000.);

        let told = told(&mut window);
        let first: usize = told[0].parse().unwrap();

        assert!((480..520).contains(&first), "{told:?}");
    }

    #[test]
    fn rows_put_before_the_first_leave_the_rest_where_they_are() {
        let top = json!({});
        let bottom = json!({ "alignment": "bottom" });

        for (kind, props, scrolled, first) in [
            ("list", &top, 50., 2),
            // One that nobody has scrolled.
            ("list", &top, 0., 0),
            ("uniform-list", &top, 50., 2),
            ("uniform-list", &top, 0., 0),
            // One that is at its end.
            ("list", &bottom, 0., 35),
        ] {
            let said = format!("{kind} {props} {scrolled}");
            let mut all = props.clone();

            all["count"] = json!(40);

            let mut window = window(kind, &all, 0..40, 20.);

            wheel(&mut window, scrolled);
            told(&mut window);

            // The rows there were are ten further on, and ten are new.
            let renamed =
                (0..40).map(|index| json!(["props", row(index), { "index": index + 10 }]));
            let mut commit: Vec<Json> = renamed.collect();

            all["count"] = json!(50);
            all["before"] = json!(10);
            commit.push(list(kind, &all)[1].clone());

            let color = seen(&mut window, 5.);

            window.commit(commit.into());
            assert_eq!(seen(&mut window, 5.), color, "{said}");

            let heard = window.heard();

            assert_eq!(
                heard.last().unwrap()["start"],
                first + 10,
                "{said} {heard:?}"
            );
        }
    }

    #[test]
    fn a_list_goes_to_a_row_that_was_never_measured() {
        for kind in ["list", "uniform-list"] {
            // They are higher than was guessed, so where a far one is can only be found out there.
            let mut window = window(kind, &json!({}), 480..520, 30.);

            window.call("rows", json!({ "id": LIST, "to": "nearest", "index": 500 }));

            for _ in 0..5 {
                window.draw();
            }

            let told = told(&mut window);

            // First where it is taken to be. Then all of it shows, as the last, since it came
            // from below.
            assert_eq!(told[1], if kind == "list" { "495" } else { "500" });
            assert!(told.last().unwrap().ends_with("..501"), "{kind} {told:?}");

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 75.), Some(500), "{kind}");
                assert_eq!(seen(&mut window, 65.), Some(499), "{kind}");
            }
        }
    }

    #[test]
    fn a_list_goes_to_a_place_in_a_row_and_by_a_distance() {
        let mut window = window("list", &json!({}), 0..60, 20.);

        window.call(
            "rows",
            json!({ "id": LIST, "to": "row", "index": 30, "offset": 5 }),
        );
        assert_eq!(told(&mut window), ["0..5", "30", "30..36"]);
        window.call("rows", json!({ "id": LIST, "to": "by", "offset": -45 }));
        assert_eq!(told(&mut window), ["28", "28..33"]);
        // Half of an odd count, and above the row, where there is nothing.
        window.call(
            "rows",
            json!({ "id": LIST, "to": "row", "index": 30.5, "offset": -45 }),
        );
        assert_eq!(told(&mut window), ["30", "30..35"]);
        window.call("rows", json!({ "id": LIST, "to": "tail" }));
        assert_eq!(told(&mut window).last().unwrap(), "995..1000");
    }

    #[test]
    fn a_place_past_the_end_of_a_list_is_its_end() {
        for (kind, to) in [
            ("list", "row"),
            ("list", "nearest"),
            ("uniform-list", "start"),
        ] {
            // Infinity is null in JSON.
            for index in [Json::Null, json!(5000)] {
                let mut window = window(kind, &json!({}), 980..1000, 20.);

                window.call("rows", json!({ "id": LIST, "to": to, "index": index }));
                window.draw();

                let told = told(&mut window);

                assert!(told.last().unwrap().ends_with("..1000"), "{to} {told:?}");
            }
        }
    }

    #[test]
    fn a_list_that_had_no_rows_shows_the_first_of_those_that_come() {
        for (props, shown) in [
            (json!({}), "0..5"),
            (json!({ "alignment": "bottom" }), "995..1000"),
            (json!({ "followTail": true }), "995..1000"),
        ] {
            for kind in ["list", "uniform-list"] {
                let mut none = props.clone();

                none["count"] = json!(0);

                let mut window = window(kind, &none, 0..0, 20.);

                told(&mut window);

                let made = [rows(0..40, 20.), rows(960..1000, 20.)].concat();

                window.commit([made, vec![list(kind, &props)[1].clone()]].concat().into());

                let shown = if kind == "list" { shown } else { "0..5" };

                assert_eq!(told(&mut window).last().unwrap(), shown, "{kind} {props}");
            }
        }
    }

    #[test]
    fn a_list_told_to_follow_its_end_says_so_before_it_draws_it() {
        let mut window = window("list", &json!({}), 0..40, 20.);

        told(&mut window);
        window.call(
            "commit",
            json!([list("list", &json!({ "followTail": true }))[1]]),
        );

        let heard = window.heard();
        let first = heard.iter().find(|event| event["type"] == "rows").unwrap();

        assert_eq!(first["start"], 995, "{heard:?}");
        assert_eq!(first["end"], Json::Null, "{heard:?}");
    }

    #[test]
    fn equal_rows_with_nothing_in_them_do_not_all_show_at_once() {
        let mut window = window("uniform-list", &json!({}), 0..40, 0.);

        assert_eq!(told(&mut window).last().unwrap(), "0..100");
    }

    #[test]
    fn a_list_of_equal_rows_puts_a_row_where_it_is_asked_to() {
        let mut window = window("uniform-list", &json!({}), 0..60, 20.);

        for (place, shown) in [
            ("start", "30..35"),
            ("end", "26..31"),
            ("center", "28..33"),
            // It shows already.
            ("nearest", "28..33"),
        ] {
            window.call("rows", json!({ "id": LIST, "to": place, "index": 30 }));

            // It is not told again when it has not moved.
            if let Some(last) = told(&mut window).last() {
                assert_eq!(last, shown, "{place}");
            }
            if drawn(&mut window) {
                let first: usize = shown.split_once("..").unwrap().0.parse().unwrap();

                assert_eq!(seen(&mut window, 5.), Some(first), "{place}");
            }
        }
    }

    #[test]
    fn a_list_at_its_end_stays_there_when_a_row_is_added() {
        for props in [
            json!({ "alignment": "bottom" }),
            json!({ "followTail": true }),
        ] {
            let of = |count: usize| {
                let mut props = props.clone();

                props["count"] = count.into();
                list("list", &props)[1].clone()
            };
            let mut window = window("list", &props, 960..1000, 20.);

            assert_eq!(told(&mut window), ["995..1000"], "{props}");

            let mut more = rows(1000..1001, 30.);

            more.push(of(1001));
            window.commit(more.into());
            assert_eq!(told(&mut window), ["996..1001"], "{props}");

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 99.), Some(1000), "{props}");
                assert_eq!(seen(&mut window, 69.), Some(999), "{props}");
            }

            // Not once it has been scrolled away from there.
            wheel(&mut window, -50.);
            told(&mut window);

            let mut more = rows(1001..1002, 20.);

            more.push(of(1002));

            let color = seen(&mut window, 50.);

            window.commit(more.into());
            assert_eq!(seen(&mut window, 50.), color, "{props}");
        }
    }

    #[test]
    fn a_few_rows_are_at_the_end_of_a_list_that_begins_there() {
        let mut window = window(
            "list",
            &json!({ "alignment": "bottom", "count": 2 }),
            0..2,
            20.,
        );

        assert_eq!(told(&mut window), ["0..2"]);

        if drawn(&mut window) {
            assert_eq!(seen(&mut window, 50.), None);
            assert_eq!(seen(&mut window, 65.), Some(0));
            assert_eq!(seen(&mut window, 85.), Some(1));
        }
    }

    #[test]
    fn what_is_in_a_row_out_of_sight_comes_into_view_when_it_is_asked_to() {
        for kind in ["list", "uniform-list"] {
            for (op, ask) in [
                ("focus", json!({ "id": row(20) + 1, "focus": true })),
                ("scroll", json!({ "id": row(20) + 1, "show": true })),
            ] {
                let mut window = window(kind, &json!({}), 0..40, 20.);

                window.activate();
                window.call(op, ask);

                for _ in 0..3 {
                    window.draw();
                }

                let heard = window.heard();
                let focused = heard.iter().any(|event| event["type"] == "focus");

                assert_eq!(focused, op == "focus", "{kind} {heard:?}");

                if drawn(&mut window) {
                    assert_eq!(seen(&mut window, 95.), Some(20), "{kind} {op}");
                }
            }
        }
    }

    #[test]
    fn one_that_a_package_scrolls_says_where_it_is_before_the_frame() {
        for kind in ["list", "uniform-list"] {
            let mut window = window(kind, &json!({}), 0..40, 20.);

            told(&mut window);
            window.update(|window, cx| {
                let list = crate::Node::find(&json!(LIST), cx).unwrap();

                list.scroll(point(px(0.), px(9950.)), window, cx);
            });
            window.draw();
            assert_eq!(told(&mut window), ["497", "497..503"], "{kind}");
        }
    }

    #[test]
    fn a_screen_reader_hears_which_of_how_many_a_row_is() {
        for kind in ["list", "uniform-list"] {
            let commit = [list(kind, &json!({ "role": "List" })), rows(0..40, 20.)].concat();
            let read = spoken(&[], commit.into(), row(3) + 1);
            let nodes = read["nodes"].as_object().unwrap();
            let row = nodes
                .values()
                .find(|node| node["aria"]["position_in_set"] == 3)
                .unwrap_or_else(|| panic!("{read}"));

            assert_eq!(row["aria"]["role"], "ListItem", "{read}");
            assert_eq!(row["aria"].get("size_of_set"), None, "{read}");

            let list = nodes.values().find(|node| node["aria"]["role"] == "List");

            assert_eq!(list.unwrap()["aria"]["size_of_set"], 1000, "{read}");
        }
    }

    /// The row the keyboard went to last.
    fn keyboard(window: &mut Harness) -> Option<u32> {
        // Once the list has gone after it, and what it has gone to is in its place.
        window.draw();
        window.draw();

        let heard = window.heard();
        let last = heard.iter().rfind(|event| event["type"] == "focus")?;

        Some((last["id"].as_u64()? as u32 - 1001) / 2)
    }

    #[test]
    fn tab_goes_on_past_the_last_row_that_shows_and_back() {
        for kind in ["list", "uniform-list"] {
            let mut window = window(kind, &json!({}), 0..40, 30.);

            window.activate();

            for _ in 0..12 {
                window.key("tab");
            }

            assert_eq!(keyboard(&mut window), Some(11), "{kind}");

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 95.), Some(11), "{kind}");
            }

            for _ in 0..10 {
                window.key("shift-tab");
            }

            assert_eq!(keyboard(&mut window), Some(1), "{kind}");

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 5.), Some(1), "{kind}");
            }
        }
    }

    #[test]
    fn tab_shows_all_of_a_row_that_shows_in_part() {
        for kind in ["list", "uniform-list"] {
            let mut window = window(kind, &json!({}), 0..40, 30.);

            window.activate();

            for _ in 0..4 {
                window.key("tab");
            }

            window.update(|window, cx| window.simulate_next_frame(cx));
            window.draw();

            if drawn(&mut window) {
                assert_eq!(seen(&mut window, 5.), Some(0), "{kind}");
                assert_eq!(seen(&mut window, 15.), Some(1), "{kind}");
            }
        }
    }

    #[test]
    fn tab_goes_on_past_the_last_row_with_a_screen_reader_on() {
        for kind in ["list", "uniform-list"] {
            let commit = [list(kind, &json!({})), rows(0..40, 30.)].concat();
            let read = spoken_after(&[], commit.into(), |_, cx| {
                for _ in 0..12 {
                    cx.simulate_keystrokes("tab");
                    frame(cx);
                }
            });
            let focus = read["gpui_focus"].as_str().unwrap();

            assert_eq!(read["nodes"][focus]["aria"]["label"], "11", "{read}");
        }
    }

    /// The view around the list in the tests of swipes.
    const AROUND: u32 = 900;

    /// A list or a view that scrolls along one axis, in a view that scrolls along another or the
    /// same, both with room.
    fn nested(kind: &str, own: &str, other: &str) -> Harness {
        let box_of = |size: &str| {
            json!({
                "size": { "width": size, "height": size },
                "flex_shrink": 0,
            })
        };
        let scrolls = |axis: &str| {
            let mut style = box_of("100px");

            style["overflow"] = json!({ axis: "Scroll" });
            json!({ "events": ["scroll"], "style": [{ "d": style }] })
        };
        let mut inner = list(kind, &scrolls(own));

        inner[2] = json!(["append", AROUND, LIST]);

        // More than shows in either. A list has its rows.
        for (id, view) in [(AROUND + 1, AROUND), (AROUND + 2, LIST)] {
            if view == AROUND || kind == "view" {
                inner.extend([
                    json!(["create", id, "view"]),
                    json!(["props", id, { "style": [{ "d": box_of("900px") }] }]),
                    json!(["append", view, id]),
                ]);
            }
        }

        if kind != "view" {
            inner.extend(rows(0..40, 20.));
        }

        let mut window = Harness::new(100., 100.);

        window.commit(json!([
            ["create", AROUND, "view"],
            ["props", AROUND, scrolls(other)],
            ["append", WINDOW, AROUND],
        ]));
        window.commit(inner.into());
        window.draw();
        window.heard();
        window
    }

    /// Moves the fingers, and gives which of the two views have moved.
    fn swipe(window: &mut Harness, touch_phase: TouchPhase, x: f32, y: f32) -> Vec<Json> {
        window.input(ScrollEvent {
            position: at(50., 50.),
            delta: ScrollDelta::Pixels(at(-x, -y)),
            touch_phase,
            ..ScrollEvent::default()
        });

        window
            .heard()
            .iter()
            .filter(|event| event["type"] == "scroll")
            .map(|event| event["id"].clone())
            .collect()
    }

    #[test]
    fn a_swipe_goes_to_the_nearest_view_that_scrolls_its_way() {
        use TouchPhase::{Ended, Moved, Started};

        for (kind, down) in [
            ("list", false),
            ("uniform-list", false),
            ("view", false),
            ("view", true),
        ] {
            let mut window = if down {
                nested(kind, "x", "y")
            } else {
                nested(kind, "y", "x")
            };
            // How far the way of the view around it, and how far its own.
            let mut swipe = |phase, other, own| {
                let (x, y) = if down { (own, other) } else { (other, own) };

                swipe(&mut window, phase, x, y)
            };

            assert_eq!(swipe(Started, 40., 1.), [AROUND], "{kind}");
            assert_eq!(swipe(Started, 1., 40.), [LIST], "{kind}");

            // A slow one whose first pixel goes the other way.
            swipe(Started, 1., 0.);
            swipe(Moved, 0., 3.);

            for _ in 0..4 {
                assert_eq!(swipe(Moved, 0., 3.), [LIST], "{kind}");
            }

            // Fingers that tremble before they go have gone nowhere by that.
            swipe(Started, 0., 1.);

            for own in [-1., 1., -1., 1., -1., 1., -1.] {
                swipe(Moved, 0., own);
            }

            assert_eq!(swipe(Moved, 9., 0.), [AROUND], "{kind}");
            assert_eq!(swipe(Moved, 9., 0.), [AROUND], "{kind}");

            // Back, so that the pointer is still over the one inside.
            swipe(Started, -99., 0.);

            // The glide after a flick too light to say which way it goes says so itself.
            swipe(Started, 2., 0.);
            swipe(Ended, 0., 0.);
            assert_eq!(swipe(Moved, 0., 9.), [LIST], "{kind}");

            // What the first pixels moved goes back.
            assert_eq!(swipe(Started, 0., 1.), [LIST], "{kind}");
            assert_eq!(swipe(Moved, 9., 0.), [AROUND, LIST], "{kind}");
            assert_eq!(swipe(Moved, 9., 0.), [AROUND], "{kind}");
        }
    }

    #[test]
    fn a_pixel_across_does_not_take_a_swipe_from_its_view() {
        use TouchPhase::{Moved, Started};

        for kind in ["list", "uniform-list", "view"] {
            let mut window = nested(kind, "y", "y");

            // Just as the swipe has gone far enough for a view to hold it.
            assert_eq!(swipe(&mut window, Started, 0., 7.), [LIST], "{kind}");
            assert!(swipe(&mut window, Moved, 1., 0.).is_empty(), "{kind}");
            assert_eq!(swipe(&mut window, Moved, 0., 9.), [LIST], "{kind}");
            assert_eq!(swipe(&mut window, Moved, 0., 9.), [LIST], "{kind}");
        }
    }

    #[test]
    fn a_row_that_scrolls_away_keeps_the_keyboard() {
        for kind in ["list", "uniform-list"] {
            let mut window = window(kind, &json!({}), 0..40, 20.);

            window.activate();
            window.press(50., 25., MouseButton::Left);
            assert_eq!(keyboard(&mut window), Some(1), "{kind}");
            wheel(&mut window, 400.);

            let heard = window.heard();
            let last = heard.last().unwrap();

            // JavaScript is told of it, to keep it made. The list stays where the wheel left it.
            assert_eq!(last["start"], 20, "{kind} {heard:?}");
            assert_eq!(last["focused"], 1, "{kind} {heard:?}");
            assert!(heard.iter().all(|event| event["type"] != "blur"), "{kind}");

            // It is still what a key clicks, and Tab goes on from there.
            window.key("enter");
            assert_eq!(window.heard()[0]["id"], row(1) + 1, "{kind}");
            window.key("tab");
            assert_eq!(keyboard(&mut window), Some(19), "{kind}");
        }
    }
}
