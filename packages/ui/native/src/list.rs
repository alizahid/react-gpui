//! What a select and a combobox choose from: a popup of options, one of which is highlighted while
//! the keyboard stays on what opened it. gpui-base has the roots of the two, which know nothing of
//! options and take no style, so it is all here. Which option is highlighted is known here and not
//! in JavaScript: an arrow key waits for nothing, and React does not render a thousand of them.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    hash::{Hash, Hasher},
    rc::Rc,
    time::{Duration, Instant},
};

use react_gpui::{
    Node,
    gpui::{
        AccessibleAction, AnyElement, App, ElementId, Empty, FocusHandle, InteractiveElement,
        IntoElement, KeyDownEvent, Keystroke, Modifiers, MouseButton, ParentElement, Pixels, Point,
        Role, StatefulInteractiveElement, Styled, Window, accesskit, canvas, div,
        prelude::FluentBuilder, px,
    },
    json,
};

use crate::{
    common::{around, inert, kept, members},
    layer::{self, Place, focused_in},
    popup::{MARGIN, float},
};

const LIST: &str = "ui.list";
const OPTION: &str = "ui.list-option";

/// How far Page Up and Page Down go, as the ARIA practices have it.
const PAGE: isize = 10;

/// How long after one letter the next still belongs to the same word.
const WORD: Duration = Duration::from_secs(1);

/// The option that is highlighted as a list opens.
#[derive(Clone, Copy, Default)]
enum Start {
    #[default]
    Chosen,
    First,
    Last,
}

/// What is kept of a list with what opens it, which is there when the list is not.
#[derive(Default)]
pub struct List {
    popup: Cell<Option<Node>>,
    /// The options that show, in order, and which of them each is.
    shown: RefCell<Vec<Node>>,
    places: RefCell<HashMap<Node, usize>>,
    /// The one that is highlighted, and its `value`, by which it is known again when the app has
    /// put others before it, or made it anew.
    on: Cell<Option<Node>>,
    at: RefCell<Option<String>>,
    start: Cell<Start>,
    /// What the options are looked through for, and whether it is the first of those that is
    /// highlighted, as it is until a key or the pointer goes to another.
    query: RefCell<String>,
    follows: Cell<bool>,
    /// Whether there is anything to show.
    visible: Cell<bool>,
    /// What has been typed on a select, and when.
    typed: RefCell<Option<(String, Instant)>>,
    /// Where the pointer was. The list can scroll under it, which is no move of the pointer.
    pointer: Cell<Point<Pixels>>,
    /// Whether the keyboard was here in the last frame.
    had: Cell<bool>,
    /// The field of a combobox.
    pub field: RefCell<Option<FocusHandle>>,
    /// Whether Return has chosen something there and is still held. It would submit next.
    pub returned: Cell<bool>,
    /// The ids of all that the highlighted option is in, and its own, from this frame, and how a
    /// screen reader knows it by them.
    path: RefCell<Vec<ElementId>>,
    active: Cell<Option<accesskit::NodeId>>,
}

fn enabled(option: &Node, cx: &App) -> bool {
    !option.flag("disabled", cx)
}

/// A prop that is a text, in small letters.
fn words(node: Node, name: &str, cx: &App) -> String {
    node.prop(name, cx)
        .as_str()
        .unwrap_or_default()
        .to_lowercase()
}

/// What opens the list that a part is of, or that is itself that.
pub fn opener(node: Node, cx: &App) -> Option<Node> {
    Place::named(&node.prop("anchor", cx), cx).map(|place| place.node)
}

impl List {
    /// The list a node opens.
    pub fn of(opener: Node, cx: &mut App) -> Rc<Self> {
        opener.keep(cx, |_| Rc::default())
    }

    /// Whether it is open, and there is something of it to see.
    pub fn shows(&self, opener: Node, cx: &App) -> bool {
        opener.flag("open", cx) && self.visible.get()
    }

    /// Settles which options show and which of them is highlighted, before they are drawn. It says
    /// whether there is something to show in this frame, and nothing was in the one before.
    fn settle(&self, popup: Node, window: &Window, cx: &App) -> bool {
        let opens = self.popup.replace(Some(popup)) != Some(popup);
        let query = words(popup, "query", cx);
        let typed = self.query.replace(query.clone()) != query;
        let filters = popup.flag("filter", cx);
        let mut shown = members(popup, OPTION, LIST, cx);

        shown.retain(|&option| !filters || words(option, "text", cx).contains(&query));
        self.places.replace(
            shown
                .iter()
                .enumerate()
                .map(|(at, &option)| (option, at))
                .collect(),
        );

        // What is typed where any text will do is not to become an option by itself.
        let free = popup.flag("freeText", cx);

        if opens {
            self.pointer.set(window.mouse_position());
            self.visible.take();
        }

        if opens || typed {
            self.follows.set(!query.is_empty() && !free);
        }

        if opens || typed && !query.is_empty() {
            self.at.take();
        }

        let can = |option: &&Node| enabled(option, cx);
        let first = || shown.iter().find(can);
        let on = if self.follows.get() {
            first()
        } else {
            let at = self.at.borrow();
            let mut same = shown.iter().filter(|option| {
                at.is_some() && option.prop("value", cx).as_str() == at.as_deref() && can(option)
            });

            // One can be there twice, as among the last ones used and among all of them.
            same.clone()
                .find(|&&option| Some(option) == self.on.get())
                .or_else(|| same.next())
                .or_else(|| match self.start.get() {
                    Start::First => first(),
                    Start::Last => shown.iter().rfind(can),
                    Start::Chosen => shown
                        .iter()
                        .find(|option| option.flag("selected", cx) && can(option))
                        .or_else(|| first().filter(|_| !free)),
                })
        };
        let on = on.copied();

        // Those of an app that has to ask for them come later, and this is still for the first.
        if !shown.is_empty() {
            self.start.take();
        }

        let before = self.at.borrow().clone();
        let visible = !shown.is_empty() || !members(popup, "ui.list-empty", LIST, cx).is_empty();
        let comes = !self.visible.replace(visible) && visible;

        self.shown.replace(shown);
        self.light(on, cx);

        if let Some(on) = on
            && (comes || *self.at.borrow() != before)
        {
            on.show(cx);
        }

        comes
    }

    fn light(&self, on: Option<Node>, cx: &App) {
        if let Some(old) = self.on.replace(on).filter(|&old| Some(old) != on) {
            old.set_state("highlighted", false, cx);
        }

        if let Some(on) = on {
            on.set_state("highlighted", true, cx);
            self.at
                .replace(on.prop("value", cx).as_str().map(str::to_owned));
        }
    }

    /// Highlights another option by a key. `to` is told which one of those that can be it is now,
    /// and how many there are.
    fn go(
        &self,
        to: impl FnOnce(Option<isize>, isize) -> isize,
        window: &mut Window,
        cx: &mut App,
    ) {
        let on = self.on.get();
        let mut shown = self.shown.borrow().clone();

        shown.retain(|option| enabled(option, cx));

        let at = shown.iter().position(|&option| Some(option) == on);
        let last = shown.len() as isize - 1;
        let to = to(at.map(|at| at as isize), last).clamp(0, last.max(0));

        self.follows.set(false);

        if let Some(&next) = shown.get(to as usize) {
            self.light(Some(next), cx);
            next.show(cx);
            window.refresh();
        }
    }

    /// Highlights the one the pointer has moved to, which shows as it is.
    fn point(&self, option: Node, at: Point<Pixels>, window: &mut Window, cx: &App) {
        if self.pointer.replace(at) != at && enabled(&option, cx) && self.on.get() != Some(option) {
            self.follows.set(false);
            self.light(Some(option), cx);
            window.refresh();
        }
    }

    /// Chooses the one that is highlighted, and says whether one is.
    pub fn choose(&self, cx: &mut App) -> bool {
        let on = self.on.get().filter(|on| enabled(on, cx));

        if let Some(on) = on {
            self.pick(on, cx);
        }

        on.is_some()
    }

    /// Tells the app of the one that is chosen.
    fn pick(&self, option: Node, cx: &mut App) {
        if let Some(popup) = self.popup.get() {
            let [text, value] = ["text", "value"].map(|name| option.prop(name, cx));

            popup.send("choose", json!({ "text": text, "value": value }), cx);
        }
    }

    fn open(&self, opener: Node, start: Start, cx: &mut App) {
        self.start.set(start);
        opener.send("change", json!({ "open": true }), cx);
    }

    /// The keys that are the same for both. It says whether the key was the list's.
    pub fn key(
        &self,
        opener: Node,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut App,
    ) -> bool {
        let Keystroke { key, modifiers, .. } = &event.keystroke;
        let alt = *modifiers == Modifiers::alt();

        if modifiers.modified() && !alt {
            return false;
        }

        if !self.shows(opener, cx) {
            // It is open all the same, with nothing in it that has what was typed.
            if key == "escape" && !alt && opener.flag("open", cx) {
                layer::close(opener, cx);

                return true;
            }

            let opens = matches!(key.as_str(), "down" | "up") && (alt || !barred(opener, cx));

            if opens {
                self.open(opener, Start::Chosen, cx);
            }

            return opens;
        }

        match key.as_str() {
            "up" if alt => layer::close(opener, cx),
            "down" if alt => (),
            _ if alt => return false,
            "escape" => return layer::escape(&event.keystroke, window, cx),
            "down" => self.go(|at, _| at.map_or(0, |at| at + 1), window, cx),
            "up" => self.go(|at, last| at.map_or(last, |at| at - 1), window, cx),
            "pagedown" => self.go(|at, _| at.unwrap_or(0) + PAGE, window, cx),
            "pageup" => self.go(|at, last| at.unwrap_or(last) - PAGE, window, cx),
            _ => return false,
        }

        true
    }

    /// The keys of a select, whose trigger is not written in. It says whether the key was its.
    pub fn select_key(
        &self,
        opener: Node,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut App,
    ) -> bool {
        let Keystroke { key, modifiers, .. } = &event.keystroke;
        let open = self.shows(opener, cx);
        let several = opener.flag("multiple", cx);
        // As the ARIA practices have it, these take what is highlighted along.
        let leaves = key == "up" && *modifiers == Modifiers::alt()
            || key == "tab" && !(modifiers.control || modifiers.alt || modifiers.platform);

        if open && leaves {
            if several || !self.choose(cx) {
                layer::close(opener, cx);
            }

            // Tab goes on.
            return key == "up";
        }

        if self.key(opener, event, window, cx) || self.letter(opener, event, window, cx) {
            return true;
        }

        if modifiers.modified() {
            return false;
        }

        match key.as_str() {
            // One that is held opens it, and is not to choose too.
            "enter" | "space" if event.is_held => (),
            "enter" | "space" if open => {
                if !self.choose(cx) {
                    layer::close(opener, cx);
                }
            }
            "enter" | "space" => self.open(opener, Start::Chosen, cx),
            "home" if open => self.go(|_, _| 0, window, cx),
            "end" if open => self.go(|_, last| last, window, cx),
            "home" => self.open(opener, Start::First, cx),
            "end" => self.open(opener, Start::Last, cx),
            // Or what it is in would go on to the next thing in it, and leave this open.
            "left" | "right" => return open,
            _ => return false,
        }

        true
    }

    /// Goes to the next option that starts with what is typed, or chooses it where the list is
    /// closed. The same letter again goes on to the next one with it.
    fn letter(
        &self,
        opener: Node,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut App,
    ) -> bool {
        let Keystroke {
            key_char,
            modifiers,
            ..
        } = &event.keystroke;
        let letter = key_char.as_deref().filter(|text| {
            !text.chars().any(char::is_control) && !modifiers.control && !modifiers.platform
        });
        let now = cx.background_executor().now();
        let typed = self.typed.take().filter(|(_, at)| now - *at < WORD);
        let Some(letter) = letter.filter(|&letter| letter != " " || typed.is_some()) else {
            return false;
        };
        let typed = typed.map(|(typed, _)| typed).unwrap_or_default() + &letter.to_lowercase();
        let first = typed.chars().next().unwrap_or_default();
        let same = typed.chars().all(|letter| letter == first);
        let text = if same { first.into() } else { typed.clone() };

        self.typed.replace(Some((typed, now)));

        if self.shows(opener, cx) {
            let shown = self.shown.borrow().clone();
            let on = shown
                .iter()
                .position(|&option| Some(option) == self.on.get());
            let from = on.map_or(0, |on| on + usize::from(same));
            let found = shown.iter().cycle().skip(from).take(shown.len());
            let found = found.copied().find(|&option| {
                enabled(&option, cx) && words(option, "text", cx).starts_with(&text)
            });

            if let Some(found) = found {
                self.light(Some(found), cx);
                found.show(cx);
                window.refresh();
            }
        } else if !opener.flag("multiple", cx) {
            // The options are not here, and JavaScript knows what they would be.
            opener.send("type", json!({ "next": same, "text": text }), cx);
        }

        true
    }

    /// Closes it once the keyboard has gone to something else, by Tab or the app. `focus` is what
    /// the keyboard is on while it is here. It is to be asked in each frame.
    pub fn watch(&self, opener: Node, focus: &FocusHandle, window: &Window, cx: &mut App) {
        let popup = self.popup.get();
        let has =
            focus.is_focused(window) || popup.is_some_and(|popup| focused_in(popup, window, cx));

        let open = opener.flag("open", cx);

        if self.had.replace(has) && !has {
            // The key is let go somewhere else then.
            self.returned.take();

            // What was typed in a field may be left there with the list closed, and is to go too.
            if open || self.field.borrow().is_some() {
                layer::close(opener, cx);
            }
        }

        // The next one to open is a new one.
        if !open {
            self.popup.take();
            self.visible.take();
            self.start.take();
        }
    }

    /// Finds the highlighted option as a screen reader knows it, once the frame is done: it says
    /// itself where it is, and nothing is around this then.
    fn know(self: &Rc<Self>, window: &mut Window, cx: &mut App) {
        let list = self.clone();

        window.defer(cx, move |window, _| {
            let path = list.path.take();

            // Drawn more than once in a frame, as the first row of a uniform list is, and known by
            // now.
            if path.is_empty() && list.on.get().is_some() {
                return;
            }

            let active = number(&path, window);

            // What has the keyboard has been drawn by now.
            if list.active.replace(active) != active {
                window.refresh();
            }
        });
    }

    /// Tells a screen reader of the option that is highlighted, on what has the keyboard. GPUI has
    /// a way for one inside of that only, and the list is not.
    pub fn tell<E: StatefulInteractiveElement>(&self, element: E, opener: Node, cx: &App) -> E {
        let open = self.shows(opener, cx);
        let active = self.active.get().filter(|_| open);

        #[cfg(test)]
        tests::ACTIVE.set(active);

        element
            .aria_expanded(open)
            .a11y_synthetic_children(move |tree| {
                let node = tree.parent_node();

                node.set_has_popup(accesskit::HasPopup::Listbox);

                if let Some(active) = active {
                    node.set_active_descendant(active);
                }
            })
    }
}

/// Whether Up and Down are the keys of a toolbar that something is in.
fn barred(node: Node, cx: &App) -> bool {
    around(node, "ui.toolbar", cx).is_some_and(|bar| bar.prop("orientation", cx) == "vertical")
}

/// The number GPUI gives something for a screen reader, by its id and those of all it is in. It is
/// right only outside of a frame.
fn number(path: &[ElementId], window: &mut Window) -> Option<accesskit::NodeId> {
    /// GPUI keeps the number to itself, but it is what an id hashes last.
    #[derive(Default)]
    struct Last(u64);

    impl Hasher for Last {
        fn finish(&self) -> u64 {
            self.0
        }

        fn write(&mut self, _: &[u8]) {}

        fn write_u64(&mut self, number: u64) {
            self.0 = number;
        }
    }

    match path {
        [] => None,
        [id] => window.with_global_id(id.clone(), |id, _| {
            let mut last = Last::default();

            id.hash(&mut last);
            Some(accesskit::NodeId(last.finish()))
        }),
        [id, rest @ ..] => window.with_id(id.clone(), |window| number(rest, window)),
    }
}

/// The list itself, at a side of what opened it.
pub fn list(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(place) = Place::named(&node.prop("anchor", cx), cx) else {
        return Empty.into_any_element();
    };
    let list = List::of(place.node, cx);

    // It scrolls to what is highlighted in the frame after, and is not to be seen before.
    let early = list.settle(node, window, cx) && list.on.get().is_some();

    if window.is_a11y_active() {
        list.know(window, cx);
    }

    if !list.visible.get() {
        return Empty.into_any_element();
    }

    let count = list.shown.borrow().len();
    let width = place.bounds.get().size.width;
    let offset = px(node.prop("offset", cx).as_f64().unwrap_or(0.) as f32);
    let beside = matches!(node.prop("side", cx).as_str(), Some("left" | "right"));
    float(
        node,
        move |popup| {
            popup
                .min_w(width)
                .overflow_y_scroll()
                .role(Role::ListBox)
                .aria_size_of_set(count)
                // The keyboard stays where it is.
                .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
        },
        move |around, at, window| {
            let room = window.viewport_size().height;
            let most = if beside {
                room - px(MARGIN * 2.)
            } else {
                at.top().max(room - at.bottom()) - offset - px(MARGIN)
            };

            if at.size.width != width {
                window.on_next_frame(|window, _| window.refresh());
            }

            // Around the popup, so that it is so where the app says how high that can be.
            around
                .flex()
                .flex_col()
                .max_h(most)
                .when(early, |around| around.opacity(0.))
        },
        window,
        cx,
    )
}

/// The list that a part inside of it is in, and what opens that.
fn within(node: Node, cx: &mut App) -> Option<(Rc<List>, Node)> {
    let opener = opener(around(node, LIST, cx)?, cx)?;

    Some((List::of(opener, cx), opener))
}

/// Something that can be chosen. What is highlighted is up to the list, and what is chosen up to
/// JavaScript.
pub fn option(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some((list, _)) = within(node, cx) else {
        return Empty.into_any_element();
    };
    let at = list.places.borrow().get(&node).copied();
    let Some(at) = at else {
        return Empty.into_any_element();
    };
    let disabled = node.flag("disabled", cx);
    let told = window.is_a11y_active() && list.on.get() == Some(node);
    let option = div()
        .id(node.id())
        .flex()
        .flex_none()
        .items_center()
        .role(Role::ListBoxOption)
        .aria_selected(node.flag("selected", cx))
        // AccessKit counts from none, and has the size of the set on the list.
        .aria_position_in_set(at)
        .children(node.contents(window, cx))
        .when(told, |option| {
            let list = list.clone();
            // By the time it is laid out all that is around it is known, such as what animates it.
            let known = canvas(
                move |_, window, _| {
                    window.with_global_id("".into(), |id, _| {
                        list.path.replace(id[..id.len() - 1].to_vec());
                    });
                },
                |_, (), _, _| (),
            );

            option.child(known.absolute())
        })
        .when(!disabled, |option| {
            let (moved, pressed) = (list.clone(), list.clone());

            option
                .on_mouse_move(move |event, window, cx| {
                    moved.point(node, event.position, window, cx);
                })
                .on_click(move |_, _, cx| {
                    if !node.pressed_inside(cx) {
                        pressed.pick(node, cx);
                    }
                })
                // By itself GPUI would press the middle of it, which may be out of sight.
                .on_a11y_action(AccessibleAction::Click, move |_, _, cx| list.pick(node, cx))
        });

    // Or a press on it would be one on nothing, which takes the keyboard away.
    let option = option.when(disabled, |option| {
        option.capture_any_mouse_down(|_, window, _| window.prevent_default())
    });

    node.view(kept(inert(option, disabled)), window, cx)
}

/// Options that go together, which are gone when none of them shows.
pub fn group(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let shows = within(node, cx).is_some_and(|(list, _)| {
        let places = list.places.borrow();

        members(node, OPTION, LIST, cx)
            .iter()
            .any(|option| places.contains_key(option))
    });

    if !shows {
        return Empty.into_any_element();
    }

    let group = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_none()
        .role(Role::Group)
        .children(node.contents(window, cx));

    node.view(group, window, cx)
}

/// What shows in place of the options when there are none.
pub fn empty(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let shows = within(node, cx).is_some_and(|(list, _)| list.shown.borrow().is_empty());

    if !shows {
        return Empty.into_any_element();
    }

    let empty = div()
        .id(node.id())
        .flex()
        .flex_col()
        .children(node.contents(window, cx));

    node.view(empty, window, cx)
}

#[cfg(test)]
pub mod tests {
    use std::cell::Cell;

    use react_gpui::{
        Json,
        gpui::{Modifiers, ScrollDelta, ScrollEvent, TouchPhase, accesskit, point, px},
        harness::{Harness, WINDOW, at, spoken},
        json,
    };

    use super::List;
    use crate::{
        common::tests::{node, told, window},
        layer::tests::{BLUE, GREEN, RED, boxed, changes, focused, left, place, sized, stop, with},
    };

    thread_local! {
        /// What a screen reader was last told is active, which GPUI's account of it leaves out.
        pub static ACTIVE: Cell<Option<accesskit::NodeId>> = const { Cell::new(None) };
    }

    /// A select or a combobox as React has it, whose list is there while it is open. What opens the
    /// list has this id and the list the next one, a field the one after, and the options are from
    /// ten on.
    #[derive(Clone)]
    pub struct Made {
        pub id: u32,
        pub parent: u32,
        pub field: bool,
        pub opener: Json,
        pub list: Json,
        pub options: Vec<Json>,
    }

    impl Made {
        /// With these options, in a window of 300 by 200. It is 100 by 20 and so is each option,
        /// which is blue, and red while it is highlighted.
        pub fn new(id: u32, texts: &[&str]) -> Self {
            Self {
                id,
                parent: WINDOW,
                field: false,
                opener: boxed([20., 20.], [100., 20.], GREEN, &["change", "focus", "type"]),
                list: json!({
                    "closeOnEscape": true,
                    "closeOnPressOutside": true,
                    "align": "start",
                    "events": ["change", "choose"],
                }),
                options: texts.iter().map(|text| option(text)).collect(),
            }
        }

        /// One with a field in it, whose list goes through the options for what is typed.
        pub fn field(id: u32, texts: &[&str]) -> Self {
            let mut made = Self::new(id, texts);

            made.field = true;
            made.list["filter"] = json!(true);
            made
        }

        fn nodes(&self) -> Vec<Vec<Json>> {
            let opener = with(
                self.opener.clone(),
                json!({ "anchor": self.id.to_string() }),
            );
            let kind = if self.field {
                "ui.combobox"
            } else {
                "ui.select-trigger"
            };
            let mut nodes = vec![node(self.id, kind, self.parent, &opener)];

            if self.field {
                let field = json!({ "events": ["backspace", "change", "focus", "submit"],
                    "anchor": self.id.to_string(),
                    "style": [{ "d": { "size": { "width": "80px", "height": "20px" } } }] });
                let button = with(
                    sized([20., 20.], BLUE, &[]),
                    json!({ "anchor": self.id.to_string() }),
                );

                nodes.push(node(self.id + 2, "ui.combobox-input", self.id, &field));
                nodes.push(node(self.id + 3, "ui.combobox-trigger", self.id, &button));
            }

            nodes
        }

        fn json(&self) -> Json {
            let list = with(self.list.clone(), json!({ "anchor": self.id.to_string() }));
            let parent = if self.field { self.id } else { self.parent };
            let mut shown = node(self.id + 1, "ui.list", parent, &list);

            for (at, option) in self.options.iter().enumerate() {
                shown.extend(node(
                    self.id + 10 + at as u32,
                    "ui.list-option",
                    self.id + 1,
                    option,
                ));
            }

            json!({
                "id": self.id,
                "parent": parent,
                "opener": with(self.opener.clone(), json!({ "anchor": self.id.to_string() })),
                "list": list,
                "shown": shown,
            })
        }
    }

    pub fn option(text: &str) -> Json {
        json!({
            "text": text,
            "value": text,
            "style": [
                { "d": {
                    "size": { "width": "100%", "height": "20px" },
                    "background": BLUE,
                } },
                { "is": ["highlighted"], "d": { "background": RED } },
            ],
        })
    }

    /// A window with these in it and these nodes before them, in which React opens and closes
    /// them, and has the list look for what is typed.
    pub fn answers(before: Vec<Vec<Json>>, made: &[Made]) -> Harness {
        let nodes = made.iter().flat_map(Made::nodes);
        let mut window = window(before.into_iter().chain(nodes).collect());
        let made: Json = made.iter().map(Made::json).collect();

        window.run(&format!(
            "globalThis.lists = {made};
             const hear = __dispatch;
             globalThis.commit = (...commands) => __host('commit', JSON.stringify(commands));
             globalThis.turn = (id, open) => {{
                 const it = lists.find((it) => it.id === id);
                 if (!!it.open === open) return '';
                 it.open = open;
                 commit(
                     ...(open ? it.shown : [['remove', it.parent, id + 1]]),
                     ['props', id, {{ ...it.opener, open }}],
                 );
                 return '';
             }};
             globalThis.__dispatch = (kind, payload) => {{
                 hear(kind, payload);
                 if (kind !== 'event') return;
                 for (const {{ id, type, sent }} of [JSON.parse(payload)].flat()) {{
                     const it = lists.find((it) => id >= it.id && id < it.id + 5000);
                     if (type === 'choose' && !it.opener.multiple) turn(it.id, false);
                     if (type !== 'change') continue;
                     if ('open' in sent) {{ turn(it.id, sent.open); continue; }}
                     turn(it.id, true);
                     commit(['props', it.id + 1, {{ ...it.list, query: sent.value }}]);
                 }}
             }}; ''"
        ));
        window
    }

    /// What a list, by its id, tells of an option that is chosen.
    pub fn chose(list: u32, text: &str) -> String {
        format!(r#"choose {list} {{"text":"{text}","value":"{text}"}}"#)
    }

    /// The `value` of what is highlighted in the list that a node opens.
    pub fn lit(window: &mut Harness, id: u32) -> Option<String> {
        window.draw();
        window.update(|_, cx| {
            let opener = react_gpui::Node::find(&json!(id), cx).unwrap();
            let on = List::of(opener, cx).on.get()?;

            Some(on.prop("value", cx).as_str()?.to_owned())
        })
    }

    pub fn open(window: &mut Harness, id: u32) -> bool {
        window.run(&format!(
            "String(!!lists.find((it) => it.id === {id}).open)"
        )) == "true"
    }

    /// Which rows under the one at 20, 20 are red, where the system can draw them.
    fn red(window: &mut Harness) -> Option<Vec<usize>> {
        window.draw();
        (0..8)
            .map(|row| window.color(110., 50. + 20. * row as f32))
            .collect::<Option<Vec<_>>>()
            .map(|colors| (0..8).filter(|&row| colors[row] == [255, 0, 0]).collect())
    }

    const CITIES: [&str; 5] = ["Amsterdam", "Berlin", "Bern", "Cairo", "Dublin"];

    fn select(texts: &[&str]) -> Harness {
        let mut window = answers(vec![], &[Made::new(3, texts)]);

        window.key("tab");
        told(&mut window);
        window
    }

    #[test]
    fn keys_open_a_select_go_through_it_and_choose() {
        for key in ["down", "up", "alt-down", "alt-up", "enter", "space"] {
            let mut window = select(&CITIES);

            window.key(key);
            assert!(open(&mut window, 3), "{key}");
            assert_eq!(lit(&mut window, 3).unwrap(), "Amsterdam", "{key}");
        }

        let mut window = select(&CITIES);

        window.key("enter");

        for (key, wanted) in [
            ("up", "Amsterdam"),
            ("down", "Berlin"),
            ("down", "Bern"),
            ("up", "Berlin"),
            ("end", "Dublin"),
            ("down", "Dublin"),
            ("home", "Amsterdam"),
            ("pagedown", "Dublin"),
            ("pageup", "Amsterdam"),
            ("right", "Amsterdam"),
            ("alt-down", "Amsterdam"),
            ("down", "Berlin"),
        ] {
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted, "{key}");
        }

        assert_eq!(told(&mut window), ["change 3 {\"open\":true}"]);

        for key in ["space", "enter", "alt-up", "tab"] {
            // This opens it the second time round.
            window.key("down");
            window.key("home");
            window.key("down");
            told(&mut window);
            window.key(key);
            assert_eq!(told(&mut window)[0], chose(4, "Berlin"), "{key}");
            assert!(!open(&mut window, 3), "{key}");
            window.call("focus", json!({ "id": 3, "focus": true }));
        }

        // From either end, and closed with nothing chosen.
        for (key, wanted) in [("end", "Dublin"), ("home", "Amsterdam")] {
            told(&mut window);
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted);
            window.key("escape");
            assert!(!open(&mut window, 3));
            assert_eq!(
                told(&mut window),
                ["change 3 {\"open\":true}", "change 4 {\"open\":false}"]
            );
        }

        // A shortcut is the app's, open or not.
        for key in ["cmd-down", "shift-enter", "ctrl-a"] {
            window.key(key);
            assert_eq!(told(&mut window), [""; 0], "{key}");
        }
    }

    #[test]
    fn a_key_that_is_held_opens_a_select_and_does_not_choose() {
        let mut window = select(&CITIES);
        let press = |window: &mut Harness, is_held: bool| {
            window.input(react_gpui::gpui::KeyDownEvent {
                keystroke: react_gpui::gpui::Keystroke::parse("enter").unwrap(),
                is_held,
                prefer_character_input: false,
            });
        };

        press(&mut window, false);
        press(&mut window, true);
        press(&mut window, true);
        assert!(open(&mut window, 3));
        assert_eq!(told(&mut window), ["change 3 {\"open\":true}"]);
    }

    #[test]
    fn a_disabled_option_is_passed_over_and_not_pressed() {
        let mut made = Made::new(3, &CITIES);

        for at in [0, 2, 4] {
            made.options[at]["disabled"] = json!(true);
        }

        let mut window = answers(vec![], &[made]);

        window.key("tab");
        window.key("down");

        for (key, wanted) in [
            ("up", "Berlin"),
            ("down", "Cairo"),
            ("down", "Cairo"),
            ("home", "Berlin"),
            ("end", "Cairo"),
            ("b", "Berlin"),
            ("d", "Berlin"),
        ] {
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted, "{key}");
        }

        told(&mut window);
        window.hover(60., 50.);
        left(&mut window, 60., 50.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        assert_eq!(told(&mut window), [""; 0]);
        // The keyboard is still on the trigger.
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Cairo");
    }

    #[test]
    fn what_is_typed_goes_to_the_next_option_that_starts_with_it() {
        let mut window = select(&[
            "Amsterdam",
            "Berlin",
            "Bern",
            "San Jose",
            "San Marino",
            "Bari",
        ]);

        window.key("down");

        for (key, wanted) in [
            ("b", "Berlin"),
            ("b", "Bern"),
            ("b", "Bari"),
            ("b", "Berlin"),
        ] {
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted);
        }

        // A second on, it is another word.
        window.wait(1000);

        for (key, wanted) in [
            ("shift-s", "San Jose"),
            ("a", "San Jose"),
            ("n", "San Jose"),
            ("space", "San Jose"),
            ("m", "San Marino"),
            ("x", "San Marino"),
        ] {
            window.key(key);
            assert_eq!(lit(&mut window, 3).unwrap(), wanted, "{key}");
        }

        // Space is only a letter in a word.
        window.wait(1000);
        told(&mut window);
        window.key("space");
        assert_eq!(told(&mut window), [chose(4, "San Marino")]);

        // Closed, JavaScript is asked for it.
        for (key, sent) in [
            ("b", r#"{"next":true,"text":"b"}"#),
            ("b", r#"{"next":true,"text":"b"}"#),
            ("e", r#"{"next":false,"text":"bbe"}"#),
        ] {
            window.key(key);
            assert_eq!(told(&mut window), [format!("type 3 {sent}")]);
        }

        assert!(!open(&mut window, 3));
    }

    #[test]
    fn a_press_opens_closes_and_chooses_and_leaves_the_keyboard_on_the_trigger() {
        let mut window = answers(vec![], &[Made::new(3, &CITIES)]);

        left(&mut window, 60., 30.);
        assert!(open(&mut window, 3));
        left(&mut window, 60., 30.);
        assert!(!open(&mut window, 3));
        left(&mut window, 60., 30.);
        told(&mut window);
        left(&mut window, 60., 70.);
        assert_eq!(told(&mut window), [chose(4, "Berlin")]);
        assert!(!open(&mut window, 3));
        // It is still there, and did not come back.
        window.key("down");
        assert_eq!(told(&mut window), ["change 3 {\"open\":true}"]);
        // Anywhere else.
        left(&mut window, 200., 180.);
        assert!(!open(&mut window, 3));
    }

    #[test]
    fn the_highlight_goes_by_the_last_of_the_keys_and_the_pointer() {
        let mut texts = vec!["Zero", "One", "Two", "Three", "Four", "Five", "Six"];

        texts.extend(["Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"]);

        let mut window = select(&texts);

        // It opens under the pointer, which does not move.
        window.hover(110., 90.);
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Zero");
        window.hover(110., 90.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Zero");
        window.hover(111., 90.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Two");
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Three");

        // There is no room for all of them, so the last scrolls them under the pointer.
        window.key("end");
        assert_eq!(lit(&mut window, 3).unwrap(), "Twelve");

        if let Some(red) = red(&mut window) {
            assert_eq!(red, [7]);
        }

        window.hover(111., 90.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Twelve");

        // So does the wheel.
        window.input(ScrollEvent {
            position: at(111., 90.),
            delta: ScrollDelta::Pixels(point(px(0.), px(20.))),
            modifiers: Modifiers::default(),
            touch_phase: TouchPhase::Moved,
            source: Default::default(),
        });
        window.hover(111., 90.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Twelve");

        if let Some(red) = red(&mut window) {
            assert!(red.is_empty(), "{red:?}");
        }

        window.hover(112., 90.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Six");
        // It is not lost as the pointer leaves, and the keys go on from there.
        window.hover(250., 90.);
        window.key("up");
        assert_eq!(lit(&mut window, 3).unwrap(), "Five");
        window.key("home");

        if let Some(red) = red(&mut window) {
            assert_eq!(red, [0]);
        }
    }

    #[test]
    fn it_opens_at_what_is_chosen_and_shows_it() {
        let texts: Vec<_> = (0..40).map(|at| at.to_string()).collect();
        let mut made = Made::new(3, &texts.iter().map(String::as_str).collect::<Vec<_>>());

        made.options[30]["selected"] = json!(true);

        let mut window = answers(vec![], &[made]);

        window.key("tab");
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "30");

        if let Some(red) = red(&mut window) {
            assert_eq!(red, [7]);
        }
    }

    #[test]
    fn options_that_come_go_and_move_leave_the_highlight_on_the_same_one() {
        let mut window = select(&CITIES);

        for key in ["down", "down", "down"] {
            window.key(key);
        }
        assert_eq!(lit(&mut window, 3).unwrap(), "Bern");

        // Two before it are gone, another is there, and it is last.
        let mut change = vec![
            json!(["remove", 4, 13]),
            json!(["remove", 4, 14]),
            json!(["append", 4, 15]),
        ];

        change.extend(node(20, "ui.list-option", 4, &option("Essen")));
        change.push(json!(["append", 4, 15]));
        window.commit(change.into());
        assert_eq!(lit(&mut window, 3).unwrap(), "Bern");
        window.key("up");
        assert_eq!(lit(&mut window, 3).unwrap(), "Essen");

        // Made anew with the same value, after a while with none.
        window.commit(json!([
            ["remove", 4, 15],
            ["remove", 4, 16],
            ["remove", 4, 17],
            ["remove", 4, 20]
        ]));

        let made: Vec<_> = [(21, "Fez"), (22, "Essen")]
            .iter()
            .flat_map(|&(id, text)| node(id, "ui.list-option", 4, &option(text)))
            .collect();

        window.commit(made.into());
        assert_eq!(lit(&mut window, 3).unwrap(), "Essen");
        // It is gone itself.
        window.commit(json!([["remove", 4, 22]]));
        assert_eq!(lit(&mut window, 3).unwrap(), "Fez");
        // And if it can no longer be chosen.
        window.commit(json!([[
            "props",
            21,
            with(option("Fez"), json!({ "disabled": true }))
        ]]));
        told(&mut window);
        window.key("enter");
        assert_eq!(told(&mut window), ["change 3 {\"open\":false}"]);
    }

    #[test]
    fn an_option_that_is_there_twice_is_two_to_the_keys_and_the_pointer() {
        let mut window = select(&["Bern", "Amsterdam", "Berlin", "Bern", "Cairo"]);

        window.key("down");

        for (key, wanted) in [
            ("down", 1),
            ("down", 2),
            ("down", 3),
            ("down", 4),
            ("up", 3),
        ] {
            window.key(key);
            lit(&mut window, 3);

            if let Some(red) = red(&mut window) {
                assert_eq!(red, [wanted], "{key}");
            }
        }

        window.hover(110., 50.);
        window.hover(110., 110.);
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Cairo");
    }

    #[test]
    fn options_that_come_after_it_opened_are_not_seen_before_they_have_scrolled() {
        let mut window = select(&[]);
        let options = (0..40).flat_map(|at| {
            let chosen = json!({ "selected": at == 30 });

            node(
                100 + at,
                "ui.list-option",
                4,
                &with(option(&at.to_string()), chosen),
            )
        });

        window.key("down");
        window.commit(options.collect());

        // In the first frame, and then in the next.
        if let Some(color) = window.color(110., 50.) {
            assert_eq!(color, [255, 255, 255]);
            assert_eq!(red(&mut window).unwrap(), [7]);
        }

        assert_eq!(lit(&mut window, 3).unwrap(), "30");
    }

    #[test]
    fn one_that_the_app_did_not_open_opens_where_the_next_key_or_press_says() {
        let mut window = select(&CITIES);

        window.run("lists[0].open = true; ''");
        window.key("end");
        window.run("lists[0].open = false; ''");
        left(&mut window, 60., 30.);
        assert_eq!(lit(&mut window, 3).unwrap(), "Amsterdam");
    }

    #[test]
    fn a_list_is_as_wide_as_its_trigger_and_as_tall_as_the_room_beside_it() {
        let long = [
            "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12",
        ];
        let short = &long[..3];

        for (texts, at, props, wanted) in [
            (short, [20., 20.], json!({}), [20., 40., 100., 60.]),
            (
                short,
                [20., 20.],
                json!({ "offset": 4 }),
                [20., 44., 100., 60.],
            ),
            (
                short,
                [20., 160.],
                json!({ "offset": 4 }),
                [20., 96., 100., 60.],
            ),
            (
                short,
                [20., 20.],
                json!({ "side": "right" }),
                [120., 20., 100., 60.],
            ),
            // As much as there is at the side with the most.
            (
                &long,
                [20., 20.],
                json!({ "offset": 4 }),
                [20., 44., 100., 152.],
            ),
            (&long, [20., 150.], json!({}), [20., 4., 100., 146.]),
            (
                &long,
                [20., 20.],
                json!({ "side": "right" }),
                [120., 4., 100., 192.],
            ),
            // What the app says, as far as there is room for it.
            (
                &long,
                [20., 20.],
                json!({ "style": [{ "d": {
                    "max_size": { "height": "80px" },
                    "min_size": { "width": "150px" },
                } }] }),
                [20., 40., 150., 80.],
            ),
            (
                &long,
                [20., 20.],
                json!({ "style": [{ "d": {
                    "max_size": { "height": "500px" },
                    "size": { "width": "40px" },
                    "min_size": { "width": "0px" },
                } }] }),
                [20., 40., 40., 156.],
            ),
        ] {
            let mut made = Made::new(3, texts);

            made.opener = boxed(at, [100., 20.], GREEN, &["change"]);
            made.list = with(made.list, props.clone());

            let mut window = answers(vec![], &[made]);

            left(&mut window, at[0] + 5., at[1] + 5.);
            assert_eq!(place(&mut window, 4), wanted, "{props}");
        }
    }

    #[test]
    fn a_list_is_wider_as_its_trigger_is() {
        let made = Made::new(3, &CITIES);
        let mut wide = made.opener.clone();
        let mut window = answers(vec![], &[made]);

        left(&mut window, 60., 30.);
        wide["style"][0]["d"]["size"]["width"] = json!("140px");
        window.commit(json!([[
            "props",
            3,
            with(wide, json!({ "anchor": "3", "open": true }))
        ]]));
        assert_eq!(place(&mut window, 4)[2], 140.);
    }

    #[test]
    fn in_a_dialog_or_a_popover_only_the_list_closes_and_the_keyboard_stays() {
        for (kind, field) in [
            ("ui.modal", false),
            ("ui.modal", true),
            ("ui.popup", false),
            ("ui.popup", true),
        ] {
            let around = json!({
                "closeOnEscape": true,
                "closeOnPressOutside": true,
                "takesKeyboard": true,
                "events": ["change"],
                "style": [{ "d": { "size": { "width": "150px", "height": "60px" } } }],
            });
            let mut made = if field {
                Made::field(3, &CITIES)
            } else {
                Made::new(3, &CITIES)
            };
            let on = if field { "focus 5" } else { "focus 3" };

            made.parent = 2;

            let mut window = answers(vec![node(2, kind, WINDOW, &around)], &[made]);

            window.draw();
            assert_eq!(focused(&mut window), [on], "{kind}");

            // By Escape.
            window.key("down");
            assert_eq!(lit(&mut window, 3).unwrap(), "Amsterdam", "{kind}");
            told(&mut window);
            window.key("escape");
            assert_eq!(told(&mut window), [r#"change 4 {"open":false}"#], "{kind}");

            // By a press on an option, outside of what the trigger is in.
            window.key("down");
            told(&mut window);

            let [x, y, _, height] = place(&mut window, 4);

            left(&mut window, x + 5., y + height - 5.);
            assert_eq!(told(&mut window), [chose(4, "Dublin")], "{kind}");
            window.key("down");
            assert_eq!(told(&mut window), [r#"change 3 {"open":true}"#], "{kind}");

            // By a press beside a dialog. One beside a popover is outside of that too.
            if kind == "ui.modal" {
                left(&mut window, 290., 190.);
                assert_eq!(changes(&mut window), [r#"change 4 {"open":false}"#]);
                window.key("down");
                assert_eq!(told(&mut window), [r#"change 3 {"open":true}"#]);
            }

            // With nothing in it to see, too.
            window.commit(json!([["props", 4, { "anchor": "3", "filter": true, "query": "x" }]]));
            window.key("escape");
            assert_eq!(told(&mut window), [r#"change 3 {"open":false}"#], "{kind}");
            window.key("escape");
            assert_eq!(told(&mut window), [r#"change 2 {"open":false}"#], "{kind}");
        }
    }

    #[test]
    fn a_toolbar_has_its_keys_until_the_list_is_open() {
        for orientation in ["horizontal", "vertical"] {
            let bar = json!({ "orientation": orientation });
            let mut made = Made::new(3, &CITIES);

            made.parent = 2;

            let mut window = answers(
                vec![node(2, "ui.toolbar", WINDOW, &bar), stop(100, 2)],
                &[made],
            );
            let [on, back] = if orientation == "vertical" {
                ["down", "up"]
            } else {
                ["right", "left"]
            };

            window.commit(stop(101, 2).into());
            window.key("tab");

            for (key, wanted) in [(on, 3), (on, 101), (back, 3)] {
                told(&mut window);
                window.key(key);
                assert_eq!(told(&mut window), [format!("focus {wanted}")], "{key}");
            }

            window.key("enter");
            told(&mut window);

            for key in ["right", "left", "home", "down", "up", "end"] {
                window.key(key);
            }

            assert_eq!(lit(&mut window, 3).unwrap(), "Dublin");
            assert_eq!(told(&mut window), [""; 0]);
        }
    }

    #[test]
    fn of_two_in_a_window_one_is_open_and_has_the_keys() {
        let mut other = Made::new(5003, &["Red", "Green"]);

        other.opener = boxed([160., 20.], [100., 20.], GREEN, &["change", "focus"]);

        let mut window = answers(vec![], &[Made::new(3, &CITIES), other]);

        left(&mut window, 60., 30.);
        window.key("down");
        assert_eq!(lit(&mut window, 3).unwrap(), "Berlin");
        left(&mut window, 200., 30.);
        assert!(!open(&mut window, 3));
        assert!(open(&mut window, 5003));
        window.key("down");
        assert_eq!(lit(&mut window, 5003).unwrap(), "Green");
        told(&mut window);
        window.key("enter");
        assert_eq!(told(&mut window), [chose(5004, "Green")]);
        // Tab closes one that is open as the keyboard goes on.
        window.key("down");
        window.key("shift-tab");
        assert!(!open(&mut window, 5003));
        window.key("down");
        assert!(open(&mut window, 3));
    }

    #[test]
    fn it_closes_when_the_app_takes_the_keyboard_away() {
        let mut window = answers(vec![stop(100, WINDOW)], &[Made::new(3, &CITIES)]);

        left(&mut window, 60., 30.);
        assert!(open(&mut window, 3));
        window.call("focus", json!({ "id": 100, "focus": true }));
        window.draw();
        assert!(!open(&mut window, 3));
    }

    #[test]
    fn one_of_several_that_is_chosen_leaves_it_open() {
        let mut made = Made::new(3, &CITIES);

        made.opener["multiple"] = json!(true);

        let mut window = answers(vec![], &[made]);

        window.key("tab");
        // It is not for a letter to say which of them are chosen.
        told(&mut window);
        window.key("b");
        assert_eq!(told(&mut window), [""; 0]);
        window.wait(1000);
        window.key("space");
        window.key("down");
        told(&mut window);
        window.key("space");
        window.key("down");
        window.key("enter");
        assert_eq!(told(&mut window), [chose(4, "Berlin"), chose(4, "Bern")]);
        assert!(open(&mut window, 3));
        window.key("tab");
        assert_eq!(told(&mut window), [r#"change 3 {"open":false}"#],);
    }

    #[test]
    fn a_button_in_a_trigger_has_its_own_keys_and_presses() {
        let mut window = answers(vec![], &[Made::new(3, &CITIES)]);

        window.commit(stop(100, 3).into());
        window.key("tab");
        window.key("tab");
        told(&mut window);

        for key in ["down", "home", "b", "enter"] {
            window.key(key);
        }

        assert_eq!(told(&mut window), ["click 100"]);

        left(&mut window, 30., 30.);
        assert_eq!(told(&mut window), ["click 100"]);
        assert!(!open(&mut window, 3));
    }

    #[test]
    fn a_disabled_select_takes_no_press_and_no_key() {
        let mut made = Made::new(3, &CITIES);

        made.opener["disabled"] = json!(true);

        let mut window = answers(vec![stop(100, WINDOW)], &[made]);

        window.key("tab");
        assert_eq!(told(&mut window), ["focus 100"]);
        left(&mut window, 60., 30.);
        window.key("space");
        assert_eq!(told(&mut window), ["click 100"]);
        assert!(!open(&mut window, 3));
    }

    /// Each node of what a screen reader is told that has this role.
    fn having<'a>(read: &'a Json, role: &str) -> Vec<&'a Json> {
        let mut nodes: Vec<_> = (read["nodes"].as_object().unwrap().values())
            .filter(|node| node["aria"]["role"] == role)
            .collect();

        nodes.sort_by_key(|node| node["aria"]["position_in_set"].as_u64());
        nodes
    }

    #[test]
    fn a_screen_reader_is_told_of_the_list_and_of_what_is_highlighted() {
        for field in [false, true] {
            let mut made = Made::new(3, &["Amsterdam", "Berlin", "Bern"]);

            made.field = field;
            made.opener = with(
                made.opener,
                json!({ "open": true, "aria-label": "City", "aria-value": "Berlin" }),
            );
            made.list["aria-label"] = json!("Cities");
            made.options[1]["selected"] = json!(true);

            for (option, name) in made.options.iter_mut().zip(["A", "B", "C"]) {
                option["aria-label"] = json!(name);
            }

            // In a group, for the way to it to be longer, and in things that move.
            let moves = json!({ "animation": { "duration": 100, "to": { "opacity": 1.0 } } });

            made.list = with(made.list, moves.clone());
            made.options[1] = with(made.options[1].take(), moves.clone());

            let mut commit = [made.nodes(), vec![vec![made.json()["shown"].clone()]]].concat();
            let shown = commit.pop().unwrap().remove(0);
            let mut commit = [commit.concat(), shown.as_array().unwrap().clone()].concat();

            commit.extend(node(
                30,
                "ui.list-group",
                4,
                &with(json!({ "aria-label": "Near" }), moves),
            ));
            commit.push(json!(["append", 30, 14]));

            let read = spoken(&[crate::module], commit.into(), if field { 5 } else { 3 });
            let on = &read["nodes"][read["gpui_focus"].as_str().unwrap()]["aria"];

            if field {
                assert_eq!(on["role"], "EditableComboBox", "{on}");
            } else {
                assert_eq!(on["role"], "ComboBox", "{on}");
                assert_eq!(on["label"], "City", "{on}");
                assert_eq!(on["value"], "Berlin", "{on}");
            }

            assert_eq!(on["expanded"], true, "{on}");

            let list = having(&read, "ListBox")[0];

            assert_eq!(list["aria"]["label"], "Cities");
            assert_eq!(list["aria"]["size_of_set"], 3);

            let options = having(&read, "ListBoxOption");
            let said = |name: &str| -> Vec<Json> {
                options.iter().map(|it| it["aria"][name].clone()).collect()
            };

            // The one in the group is after the others now.
            assert_eq!(said("label"), ["A", "C", "B"]);
            assert_eq!(said("position_in_set"), [0, 1, 2]);
            assert_eq!(said("selected"), [false, false, true]);
            // It is by this that it is found, and GPUI has no other way to it.
            assert_eq!(
                options[2]["accesskit_id"],
                ACTIVE.get().unwrap().0.to_string()
            );
        }
    }

    /// With a frame asked for again and again, this does not come back.
    #[test]
    fn what_is_highlighted_is_known_in_a_row_that_is_drawn_twice() {
        let mut made = Made::new(3, &CITIES);

        made.parent = 51;
        made.opener = with(sized([100., 20.], GREEN, &[]), json!({ "open": true }));
        made.options[1]["selected"] = json!(true);

        let rows = with(sized([100., 100.], BLUE, &[]), json!({ "count": 1 }));
        let mut commit = node(50, "uniform-list", WINDOW, &rows);

        commit.extend(node(51, "row", 50, &json!({ "index": 0 })));
        commit.extend(made.nodes().concat());
        commit.extend(made.json()["shown"].as_array().unwrap().clone());

        let read = spoken(&[crate::module], commit.into(), 3);

        assert_eq!(
            having(&read, "ListBoxOption")[1]["accesskit_id"],
            ACTIVE.get().unwrap().0.to_string()
        );
    }

    /// What a long list costs, as React would make it. It checks nothing:
    ///
    /// ```sh
    /// cargo test --release -p react-gpui-ui --lib -- --ignored --nocapture what_a_long_list_costs
    /// ```
    #[test]
    #[ignore = "a benchmark"]
    fn what_a_long_list_costs() {
        fn took(act: impl FnOnce()) -> f64 {
            let started = std::time::Instant::now();

            act();
            started.elapsed().as_secs_f64() * 1000.
        }

        for count in [100, 1000, 10_000] {
            for field in [false, true] {
                let mut made = Made::new(3, &[]);

                made.field = field;
                made.opener["open"] = json!(true);
                made.list["filter"] = json!(field);

                let mut window = window(made.nodes());
                let shown = node(4, "ui.list", 3, &with(made.list, json!({ "anchor": "3" })));
                let commands: Json = (shown.into_iter())
                    .chain((0..count).flat_map(|n| {
                        let (id, name) = (100 + n * 3, format!("Item {n}"));

                        [
                            node(id, "ui.list-option", 4, &option(&name)),
                            node(id + 1, "paragraph", id, &json!({})),
                            vec![
                                json!(["create", id + 2, "raw"]),
                                json!(["text", id + 2, name]),
                                json!(["append", id + 1, id + 2]),
                            ],
                        ]
                        .concat()
                    }))
                    .collect();

                window.key("tab");

                let opens = took(|| {
                    window.commit(commands);
                    window.draw();
                });
                let moves = (0..20)
                    .map(|_| took(|| window.key("down")))
                    .fold(f64::INFINITY, f64::min);

                println!("{count}, field {field}: open {opens:.1} ms, key {moves:.1} ms");
            }
        }
    }
}
