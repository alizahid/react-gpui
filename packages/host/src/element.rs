//! What a package draws with: a node of React's tree to read, and all the host does for a node
//! of its own, done for an element the package makes.

use std::{any::TypeId, cell::RefCell, iter::successors, ops::Range, rc::Rc, sync::Arc};

use gpui::{
    AnyElement, AnyWindowHandle, App, Bounds, ElementId, FocusHandle, HighlightStyle, Hsla,
    ImageCacheError, IntoElement, Pixels, Point, RenderImage, Size, StatefulInteractiveElement,
    Styled, Window, point, px,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    images,
    scroll::Scroll,
    style,
    text::Paragraph,
    tree::{self, Ask, State},
    view,
};

/// Draws a node. It is called for each frame the node is in, and no JavaScript runs during it.
pub type Draw = fn(Node, &mut Window, &mut App) -> AnyElement;

/// A node of React's tree: an element a package draws, or something inside one.
///
/// It is only a name for the node, so what GPUI calls later can keep a copy: what draws a
/// popover, or hears a click. Once React has taken the node away, or the app has been loaded
/// again, it has no props and nothing inside it, and what is sent to it goes nowhere.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Node {
    id: u32,
    /// The load of the app it is from. Ids start over in the next one.
    load: u32,
}

/// How far a view or a list is scrolled, and how far it can be.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Scrolled {
    /// How far it is from its start, from zero to `max`.
    pub at: Point<Pixels>,
    pub max: Point<Pixels>,
    /// The size of what shows of it.
    pub view: Size<Pixels>,
}

fn tree(cx: &App) -> Rc<RefCell<State>> {
    cx.global::<HostHandle>().0.state.clone()
}

impl Node {
    pub(crate) fn new(state: &State, id: u32) -> Self {
        Self {
            id,
            load: state.load,
        }
    }

    /// The node a ref is of, by the `id` it has in JavaScript. A package's `ref.select()` calls
    /// its module with that.
    pub fn find(id: &Json, cx: &App) -> Option<Self> {
        let state = tree(cx);
        let state = state.borrow();
        let id = id.as_u64()? as u32;

        state.nodes.contains_key(&id).then(|| Self::new(&state, id))
    }

    fn of(self, state: &State) -> Option<&tree::Node> {
        state
            .nodes
            .get(&self.id)
            .filter(|_| state.load == self.load)
    }

    fn read<R>(self, cx: &App, read: impl FnOnce(&State, &tree::Node) -> R) -> Option<R> {
        // Shared, as every borrow is while a frame is made, so one inside another is fine.
        let state = tree(cx);
        let state = state.borrow();

        self.of(&state).map(|node| read(&state, node))
    }

    /// Its id for GPUI: `div().id(node.id())`.
    pub fn id(self) -> ElementId {
        // As the host's own elements have it.
        (self.id as usize).into()
    }

    /// The window it is in, unless that has not opened yet. JavaScript is often called by
    /// something that window is doing, so change it in a `cx.defer`.
    pub fn window(self, cx: &App) -> Option<AnyWindowHandle> {
        self.read(cx, |state, _| {
            let mut id = self.id;

            loop {
                if let Some(window) = state.windows.get(&id) {
                    return Some(*window);
                }

                id = state.nodes.get(&id)?.parent?;
            }
        })?
    }

    /// Whether it is of this kind, `ui.tab`: to tell apart what is inside another.
    pub fn is(self, kind: &str, cx: &App) -> bool {
        self.read(cx, |_, node| node.kind == kind) == Some(true)
    }

    /// A prop, as JavaScript gave it, or `null` without one. A function is not here: it is
    /// called with [`Node::send`]. Nor are `style`, `animation` and `spring`, which
    /// [`Node::view`] puts on.
    pub fn prop(self, name: &str, cx: &App) -> Json {
        self.read(cx, |_, node| node.props.get(name).cloned())
            .flatten()
            .unwrap_or_default()
    }

    /// Whether a prop is `true`.
    pub fn flag(self, name: &str, cx: &App) -> bool {
        self.read(cx, |_, node| node.flag(name)) == Some(true)
    }

    /// A prop that is a colour, written as one in a style is: `#rrggbb`.
    pub fn color(self, name: &str, cx: &App) -> Option<Hsla> {
        self.read(cx, |_, node| node.props.get(name).and_then(style::color))?
    }

    /// The text in it as the one string it is, as a `<Text>` has it, and the style of each part of
    /// that which a `<Text>` nested in it gives one. A nested one's `onClick` is not known of here.
    pub fn text(self, window: &Window, cx: &App) -> (String, Vec<(Range<usize>, HighlightStyle)>) {
        let width = f32::from(window.viewport_size().width);
        let said = self.read(cx, |state, node| Paragraph::of(state, node, width));

        said.map(|said| (said.text, said.highlights))
            .unwrap_or_default()
    }

    /// The image a `src` names, once it is there, for GPUI's `ImageSource::Custom`. It is found,
    /// fetched, kept and let go of as that of an `<Image>` with this `src` is, and the view that
    /// asks is drawn again when it is there. Ask for it each time the node is drawn: one that is
    /// not asked for then is no longer the node's.
    pub fn image(
        self,
        src: &str,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Result<Arc<RenderImage>, ImageCacheError>> {
        // ponytail: read again in each frame, and GPUI keeps what it decodes for as long as the
        // app runs. Keep it on the node if an app has large ones in what a package draws.
        if let Some(image) = tree::embedded(src) {
            return Arc::new(image).use_render_image(window, cx).map(Ok);
        }

        let key = self.read(cx, |state, node| {
            let key = (state.resource(src), None);

            node.asked.borrow_mut().insert(key.clone());
            key
        })?;

        images::load(&key, window, cx).map(|image| image.map(|(image, _)| image))
    }

    /// Scrolls to what is at these bounds of the window, such as a line of the text in it. The node
    /// moves, if it scrolls, and the views and lists around it. As `scroll`, it is for an event.
    pub fn reveal(self, mut bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
        for node in successors(Some(self), |node| node.parent(cx)).collect::<Vec<_>>() {
            if let Some(scroll) = node.scroller(cx) {
                bounds = scroll.reveal(bounds);
                node.scrolled_to(&scroll, window, cx);
            }
        }
    }

    /// The node it is in, for a part to find what it is a part of.
    pub fn parent(self, cx: &App) -> Option<Self> {
        self.read(cx, |state, node| {
            node.parent.map(|parent| Self::new(state, parent))
        })?
    }

    /// The nodes inside it. What its `tooltip` and `dragPreview` show is not among them.
    pub fn children(self, cx: &App) -> Vec<Self> {
        self.read(cx, |state, node| {
            node.children
                .iter()
                .filter(|child| {
                    state.nodes.get(child).is_some_and(|child| {
                        !child.hidden && !matches!(child.kind.as_str(), "tooltip" | "preview")
                    })
                })
                .map(|&child| Self::new(state, child))
                .collect()
        })
        .unwrap_or_default()
    }

    /// The node as it shows in the tree, whoever draws it, with all that is inside it. Nothing
    /// for one that shows nothing.
    pub fn draw(self, window: &mut Window, cx: &mut App) -> Option<AnyElement> {
        let state = tree(cx);
        let state = state.borrow();
        let width = f32::from(window.viewport_size().width);

        self.of(&state)?;
        view::build(&state, self.id, width, window, cx)
    }

    /// What is inside it, drawn.
    pub fn contents(self, window: &mut Window, cx: &mut App) -> Vec<AnyElement> {
        self.children(cx)
            .into_iter()
            .filter_map(|child| child.draw(window, cx))
            .collect()
    }

    /// Makes an element all that a `<View>` is but for the keyboard, which [`Node::focus`] is
    /// for: all of [`Node::decorate`], and it scrolls, is dragged, and moves by `animation` and
    /// `spring`. Of its own it is to have no `on_drag`, and no `track_scroll`, which would be
    /// replaced without a word.
    ///
    /// `onLayout` and `ref.scrollIntoView()` are of what the node's own [`Draw`] makes, and not
    /// of an element something around it makes for it. After [`Node::raise`], `onLayout` is of the
    /// element given to this.
    pub fn view<E>(self, element: E, window: &Window, cx: &App) -> AnyElement
    where
        E: Styled + StatefulInteractiveElement + IntoElement + 'static,
    {
        let state = tree(cx);
        let state = state.borrow();

        match self.of(&state) {
            Some(node) => {
                let laid = view::lifted(&state, self.id)
                    .then(|| view::listened(&state, node, self.id))
                    .flatten();

                view::viewed(element, &state, node, self.id, window, false, laid)
            }
            None => element.into_any_element(),
        }
    }

    /// Gives an element the node's styles, with every state they can be for, its events, its
    /// tooltip, and what a screen reader is told of it. It is still the element it was, for a
    /// component that wants one of its own parts.
    ///
    /// GPUI takes one `hover`, one `on_hover` and one `tooltip` for an element, and these are the
    /// app's to set here. Put the package's own on something inside or around it. A role the
    /// package gave a [`gpui::div`] stays, unless the app gives it another. A component of a type
    /// of its own is to set its role as it is drawn, or after this.
    pub fn decorate<E>(self, element: E, window: &Window, cx: &App) -> E
    where
        E: Styled + StatefulInteractiveElement + 'static,
    {
        let state = tree(cx);
        let state = state.borrow();

        match self.of(&state) {
            Some(node) => view::decorate(element, &state, node, self.id, window),
            None => element,
        }
    }

    /// Gives an element that hears nothing the node's styles. Of the states they can be for, it
    /// has those the node is in, `:disabled` and those of the keyboard, and not the pointer's.
    pub fn styled<E: Styled>(self, element: E, window: &Window, cx: &App) -> E {
        let state = tree(cx);
        let state = state.borrow();

        match self.of(&state) {
            Some(node) => view::styled(element, &state, node, self.id, window),
            None => element,
        }
    }

    /// What the node has the keyboard by, for the element to `track_focus`. It makes
    /// `ref.focus()`, `autoFocus`, `tabIndex`, `onFocus` and `onBlur` work, and the styles for the
    /// keyboard. `own` is for a component that makes its own, as an input does.
    ///
    /// It is to be asked for in each frame, before the function that draws the node returns, and
    /// not by the `render` of a view that function returns.
    pub fn focus(self, own: Option<FocusHandle>, window: &mut Window, cx: &mut App) -> FocusHandle {
        let state = tree(cx);
        let state = state.borrow();
        let Some(node) = self.of(&state) else {
            return own.unwrap_or_else(|| cx.focus_handle());
        };

        let mut focuses = state.focuses.borrow_mut();
        let (handle, _) = focuses.entry(self.id).or_insert_with(|| {
            // As if its ref had been asked to, so it is scrolled to as well.
            if node.flag("autoFocus") {
                state.wanted.borrow_mut().push((self.id, Ask::Focus));
            }

            (cx.focus_handle(), false)
        });

        if let Some(own) = own {
            *handle = own;
        }

        let handle = view::ordered(handle.clone(), node);

        view::obey(&state, self.id, &handle, !node.flag("disabled"), window, cx);
        handle
    }

    /// Paints an element of the node's over the window: GPUI's `deferred`, and of two the one with
    /// the higher `priority` is painted later. In a `tooltip` or a `dragPreview`, which GPUI draws
    /// after all of those, it is painted where it is. A `deferred` of the package's own would panic
    /// there.
    pub fn defer(self, element: impl IntoElement, priority: usize, cx: &App) -> AnyElement {
        let priority = self.read(cx, |state, node| view::over(state, node, priority));

        view::defer(element, priority.flatten())
    }

    /// Presses the node as Return does, with the keyboard brought to it. It is for what a screen
    /// reader asks of a control: without an `on_a11y_action` for `AccessibleAction::Click` GPUI
    /// presses the mouse at the middle of it, whatever is there.
    pub fn press(self, window: &mut Window, cx: &mut App) {
        if self.read(cx, |_, _| ()).is_some() {
            view::press(self.id, window, cx);
        }
    }

    /// Says that the package paints what is inside the node over the window, by [`Node::defer`]
    /// with this priority. An `<Anchored>` and what has a `deferred` of its own in there are then
    /// painted over it, and not under it. It holds until it is said again or the node is gone.
    pub fn raise(self, priority: usize, cx: &App) {
        self.read(cx, |state, _| {
            state.raised.borrow_mut().insert(self.id, priority)
        });
    }

    /// Says that the node is in a state, or no longer: `highlighted` turns on `:highlighted` in its
    /// style, as a prop of that name does. It is for what a package knows before JavaScript could
    /// say it, as which row the arrow keys are on. It holds until it is said again or the node is
    /// gone. A node drawn after this in a frame has it in that frame.
    pub fn set_state(self, state: &'static str, on: bool, cx: &App) {
        self.read(cx, |_, node| {
            let mut states = node.states.borrow_mut();

            states.retain(|&other| other != state);

            if on {
                states.push(state);
            }
        });
    }

    /// Has the views around it scroll until it shows, as `ref.scrollIntoView()` does, the next
    /// time it is drawn.
    pub fn show(self, cx: &App) {
        self.read(cx, |state, _| {
            state.wanted.borrow_mut().push((self.id, Ask::Show));
        });
    }

    /// Whether the last press was on something inside it that takes presses, such as a link in its
    /// text, or anywhere in an `<Anchored>` inside it. A checkbox is not to be ticked by one on a
    /// link in its label. What takes the keyboard by a press and has no `onClick` or `onMouseDown`,
    /// as a field, is not known of here.
    pub fn pressed_inside(self, cx: &App) -> bool {
        self.read(cx, |state, _| view::pressed_inside(state, self.id)) == Some(true)
    }

    /// What the package keeps for the node from one frame to the next, such as the `Entity` a
    /// component keeps its state in. `make` makes it the first time. It is dropped when React
    /// takes the node away. There is one of each type: put two of the same in a struct.
    pub fn keep<T: Clone + 'static>(self, cx: &mut App, make: impl FnOnce(&mut App) -> T) -> T {
        let kept = self.read(cx, |state, _| {
            state
                .kept
                .borrow()
                .get(&self.id)?
                .get(&TypeId::of::<T>())?
                .downcast_ref::<T>()
                .cloned()
        });

        if let Some(kept) = kept.flatten() {
            return kept;
        }

        let made = make(cx);

        self.read(cx, |state, _| {
            state
                .kept
                .borrow_mut()
                .entry(self.id)
                .or_default()
                .insert(TypeId::of::<T>(), Box::new(made.clone()))
        });

        made
    }

    fn scroller(self, cx: &App) -> Option<Scroll> {
        self.read(cx, |state, _| state.scrolls.borrow().get(&self.id).cloned())?
    }

    /// Where the node is scrolled to, as it was last laid out and has been moved since. Nothing
    /// for one that does not scroll, or has not been drawn yet.
    pub fn scrolled(self, cx: &App) -> Option<Scrolled> {
        let scroll = self.scroller(cx)?;

        Some(Scrolled {
            at: -scroll.at(),
            max: scroll.max(),
            view: scroll.view().size,
        })
    }

    /// Scrolls the node to a place, as far as it goes. JavaScript is told at once, and what it
    /// renders for that is in the next frame. So it is for what hears of an event, not for use
    /// while a frame is made.
    pub fn scroll(self, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
        if let Some(scroll) = self.scroller(cx) {
            let max = scroll.max();
            let to = point(to.x.clamp(px(0.), max.x), to.y.clamp(px(0.), max.y));

            scroll.go(-to);
            self.scrolled_to(&scroll, window, cx);
        }
    }

    /// Has JavaScript hear of a move, and the window drawn again.
    fn scrolled_to(self, scroll: &Scroll, window: &mut Window, cx: &mut App) {
        let listens = self.read(cx, |_, node| node.hears("scroll")) == Some(true);

        scroll.tell(self.id, listens, cx);
        window.refresh();
    }

    /// Says that a scrollbar of the node is being dragged, or has been let go. Until then the
    /// length of a list does not change by the rows that are measured on the way.
    pub fn hold(self, held: bool, cx: &App) {
        if let Some(scroll) = self.scroller(cx) {
            scroll.held(held);
        }
    }

    /// Calls the node's handler for an event, `onChange` for `change`, with what is in
    /// `payload`, an object. JavaScript runs once GPUI is done with what it is doing, so this
    /// can be called from anywhere. One that is `disabled` calls nothing, as no `<View>` does.
    pub fn send(self, event: &'static str, payload: Json, cx: &mut App) {
        // Now, and not when the event is told: one press can send two, and the first disable it.
        if self.flag("disabled", cx) {
            return;
        }

        cx.defer(move |cx| {
            if self.read(cx, |_, node| node.hears(event)) == Some(true) {
                // Apart from what is the host's, so that it can have any name in it.
                let event = json!({ "id": self.id, "type": event, "sent": payload });

                emit(cx, "event", event);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use std::{cell::Cell, rc::Weak};

    use gpui::{
        Div, InteractiveElement, MouseButton, ParentElement, Resource, Stateful, canvas, div, img,
        prelude::FluentBuilder,
    };

    use super::*;
    use crate::{
        Context, Grip, Module, Reply, Root,
        harness::{Harness, WINDOW},
    };

    thread_local! {
        /// The last `test.box` drawn, as something outside of a frame would have it.
        static LAST: Cell<Option<Node>> = const { Cell::new(None) };
        /// What the last `test.box` keeps.
        static KEPT: RefCell<Weak<()>> = const { RefCell::new(Weak::new()) };
        /// The node GPUI's own state for that element was made for.
        static FIRST: Cell<Option<Node>> = const { Cell::new(None) };
    }

    struct Test;

    fn column(node: Node) -> Stateful<Div> {
        div().flex().flex_col().id(node.id())
    }

    /// All a `<View>` is, and it tracks its own focus, which a key moves on from it.
    fn whole(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let kept = node.keep(cx, |_| Rc::new(()));

        // Another type is kept beside that, and what GPUI keeps for this line is not shared
        // with the other nodes it draws.
        assert_eq!(node.keep(cx, |_| node), node);
        assert_eq!(*window.use_state(cx, |_, _| node).read(cx), node);

        let first = window.use_keyed_state(node.id(), cx, |_, _| node);

        FIRST.set(Some(*first.read(cx)));
        KEPT.set(Rc::downgrade(&kept));
        LAST.set(Some(node));

        let focus = node.focus(None, window, cx);
        let element = column(node)
            .track_focus(&focus)
            .on_click(move |_, _, cx| node.send("change", json!({ "value": 5 }), cx))
            .on_key_down(|event, window, cx| {
                if event.keystroke.key == "down" {
                    window.focus_next(cx);
                }
            })
            .children(node.contents(window, cx));

        node.view(element, window, cx)
    }

    /// Shows what is inside it, and has the keyboard, only while it is open.
    fn fold(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let element = column(node).when(node.flag("open", cx), |element| {
            element
                .track_focus(&node.focus(None, window, cx))
                .children(node.contents(window, cx))
        });

        node.decorate(element, window, cx).into_any_element()
    }

    /// Makes the element of each thing inside it, as one with parts of its own type has to.
    fn parts(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let parts: Vec<_> = node
            .children(cx)
            .into_iter()
            .map(|part| {
                assert_eq!(part.parent(cx), Some(node));

                let focus = part.focus(None, window, cx);

                part.decorate(column(part).track_focus(&focus), window, cx)
            })
            .collect();

        node.view(column(node).children(parts), window, cx)
    }

    /// Has the keyboard by something it tells nobody of.
    fn alone(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let own = node.keep(cx, |cx| cx.focus_handle().tab_stop(true));

        node.view(column(node).track_focus(&own), window, cx)
    }

    /// Has the keyboard on something inside it, and a part of its own that is only styled.
    fn field(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let own = node.keep(cx, |cx| cx.focus_handle());
        let focus = node.focus(Some(own), window, cx);
        let part = node
            .children(cx)
            .into_iter()
            .find(|child| child.is("test.part", cx))
            .map(|part| part.styled(div(), window, cx));
        let inside = div()
            .id("inside")
            .size(px(10.))
            .track_focus(&focus)
            .children(part);

        node.decorate(column(node), window, cx)
            .child(inside)
            .into_any_element()
    }

    /// Draws what is inside it as it is laid out, over the rest of the window, as a popover does.
    fn late(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        let priority = node.prop("over", cx).as_u64().unwrap_or(0) as usize;

        node.raise(priority, cx);

        let content = canvas(
            move |bounds, window, cx| {
                let content = div()
                    .absolute()
                    .left(bounds.left())
                    .top(bounds.top())
                    .children(node.contents(window, cx));
                let mut content = node.defer(content, priority, cx);

                content.prepaint_as_root(bounds.origin, window.viewport_size().into(), window, cx);
                content
            },
            |_, mut content, window, cx| content.paint(window, cx),
        );

        node.decorate(column(node), window, cx)
            .child(content)
            .into_any_element()
    }

    /// Is itself over the window, with a box of another size where it is in that.
    fn over(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
        node.raise(1, cx);

        let element = column(node).children(node.contents(window, cx));

        let element = node.defer(node.view(element, window, cx), 0, cx);

        div().size(px(50.)).child(element).into_any_element()
    }

    /// Asks for its image only as it is laid out, as a document does.
    fn picture(node: Node, _: &mut Window, cx: &mut App) -> AnyElement {
        let src = node.prop("src", cx);

        div()
            .children(src.as_str().map(|src| {
                let src = src.to_owned();

                img(move |window: &mut Window, cx: &mut App| node.image(&src, window, cx))
            }))
            .into_any_element()
    }

    impl Module for Test {
        fn name(&self) -> &'static str {
            "test"
        }

        fn elements(&self) -> &'static [(&'static str, Draw)] {
            &[
                ("box", whole),
                ("field", field),
                ("late", late),
                ("over", over),
                ("fold", fold),
                ("parts", parts),
                ("alone", alone),
                ("picture", picture),
                ("part", |_, _, _| div().into_any_element()),
            ]
        }

        /// What `ref.current.paint()` of a package's would call: it does something to the window.
        fn call_async(&mut self, _: &str, payload: Json, reply: Reply, cx: &mut App) {
            let node = Node::find(&payload["id"], cx);
            let window = node.and_then(|node| node.window(cx));

            cx.defer(move |cx| {
                let size = window.and_then(|window| {
                    window
                        .update(cx, |_, window, _| window.viewport_size())
                        .ok()
                });

                reply.send(cx, Ok(json!(size.map(|size| f32::from(size.width)))));
            });
        }
    }

    fn module(_: &Context) -> Box<dyn Module> {
        Box::new(Test)
    }

    fn window() -> Harness {
        let mut window = Harness::with(100., 100., &[module]);

        window.activate();
        window
    }

    fn square(size: f32, color: &str) -> Json {
        let size = format!("{size}px");

        json!({ "d": { "size": { "width": size, "height": size }, "background": color } })
    }

    fn color(state: &str, color: &str) -> Json {
        json!({ "s": state, "d": { "background": color } })
    }

    /// The commands that make a node and put it in another.
    fn node(id: u32, kind: &str, parent: u32, props: Json) -> Vec<Json> {
        vec![
            json!(["create", id, kind]),
            json!(["props", id, props]),
            json!(["append", parent, id]),
        ]
    }

    fn types(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .map(|event| format!("{} {}", event["id"], event["type"].as_str().unwrap()))
            .collect()
    }

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);

    #[test]
    fn what_a_package_draws_has_styles_and_events() {
        let mut window = window();

        window.commit(Json::Array(node(
            2,
            "test.box",
            WINDOW,
            json!({
                "events": ["change", "click", "mouseEnter"],
                "checked": true,
                "style": [
                    square(50., "#ffffff"),
                    { "is": ["checked"], "d": { "background": "#ff0000" } },
                    color("hover", "#0000ff"),
                ],
            }),
        )));

        if let Some(red) = window.color(25., 25.) {
            assert_eq!(Some(red), RED);
            window.hover(25., 25.);
            assert_eq!(window.color(25., 25.), BLUE);
        }

        window.press(25., 25., MouseButton::Left);

        let heard = window.heard();
        let change = heard.iter().find(|event| event["type"] == "change");

        assert_eq!(heard.len(), 3, "{heard:?}");
        assert_eq!(
            change,
            Some(&json!({ "id": 2, "type": "change", "sent": { "value": 5 } }))
        );
    }

    #[test]
    fn a_package_says_what_a_node_is_in_and_has_it_show() {
        let mut window = window();
        let props = || {
            json!({ "style": [
                { "d": {
                    "size": { "width": "100px", "height": "100px" },
                    "flex_shrink": 0.0,
                    "background": "#ff0000",
                } },
                { "is": ["highlighted"], "d": { "background": "#00ff00" } },
            ] })
        };
        let shows = |window: &mut Harness, wanted: Option<[u8; 3]>| {
            if let Some(shown) = window.color(50., 50.) {
                assert_eq!(Some(shown), wanted);
            }
        };

        window.commit(Json::Array(
            [
                node(
                    2,
                    "view",
                    WINDOW,
                    json!({ "style": [{ "d": {
                        "size": { "width": "100px", "height": "100px" },
                        "overflow": { "x": "Hidden", "y": "Scroll" },
                    } }] }),
                ),
                node(3, "test.box", 2, props()),
                node(4, "test.box", 2, props()),
            ]
            .concat(),
        ));
        shows(&mut window, RED);

        let last = LAST.get().unwrap();

        window.update(|_, cx| last.set_state("highlighted", true, cx));
        window.draw();
        shows(&mut window, RED);
        window.update(|_, cx| last.show(cx));
        window.draw();
        window.draw();
        shows(&mut window, GREEN);
        // React says nothing of it.
        window.commit(json!([["props", 4, props()]]));
        shows(&mut window, GREEN);
        window.update(|_, cx| last.set_state("highlighted", false, cx));
        window.draw();
        shows(&mut window, RED);
    }

    #[test]
    fn what_a_package_draws_has_the_keyboard() {
        let mut window = window();
        let states = || {
            json!([
                square(50., "#ffffff"),
                color("focusWithin", "#00ff00"),
                color("focus", "#ff0000"),
                color("focusVisible", "#0000ff"),
            ])
        };
        let props = || json!({ "events": ["focus", "blur"], "style": states() });

        // The first has it itself, and the second on something inside of it.
        window.commit(Json::Array(
            [
                node(2, "test.box", WINDOW, props()),
                node(3, "test.field", WINDOW, props()),
                node(
                    4,
                    "test.part",
                    3,
                    json!({ "style": [
                    square(10., "#ffffff"),
                    color("disabled", "#ff0000"),
                ] }),
                ),
            ]
            .concat(),
        ));

        window.key("tab");
        assert_eq!(types(&mut window), ["2 focus"]);

        let drawn = window.color(25., 25.).is_some();
        let colors = |window: &mut Harness| [window.color(25., 25.), window.color(25., 75.)];
        let white = Some([255, 255, 255]);

        if drawn {
            assert_eq!(colors(&mut window), [BLUE, white]);
        }

        window.key("tab");
        assert_eq!(types(&mut window), ["2 blur", "3 focus"]);

        if drawn {
            assert_eq!(colors(&mut window), [white, BLUE]);
            // By the mouse it has the keyboard, and does not show it as Tab does.
            window.press(5., 55., MouseButton::Left);
            assert_eq!(colors(&mut window), [white, RED]);
        }

        window.heard();
        window.call("focus", json!({ "id": 2, "focus": true }));
        assert_eq!(types(&mut window), ["3 blur", "2 focus"]);
        window.call("focus", json!({ "id": 2, "focus": false }));
        assert_eq!(types(&mut window), ["2 blur"]);

        // One is asked to give it up as another is given it, in whichever order.
        window.call("focus", json!({ "id": 3, "focus": true }));
        window.heard();
        window
            .host
            .run(r#"__host('focus', '{"id":2,"focus":true}'); ''"#);
        window.call("focus", json!({ "id": 3, "focus": false }));
        assert_eq!(types(&mut window), ["3 blur", "2 focus"]);

        // One that is disabled is not said to have it.
        window.call("focus", json!({ "id": 2, "focus": true }));
        window.commit(json!([
            ["props", 2, { "events": ["focus", "blur"], "disabled": true, "style": states() }],
            ["props", 4, { "disabled": true, "style": [
                square(10., "#ffffff"),
                color("disabled", "#ff0000"),
            ] }],
        ]));
        assert!(types(&mut window).contains(&"2 blur".to_owned()));

        if drawn {
            assert_eq!(window.color(25., 25.), white);
            // The part that is only styled.
            assert_eq!(window.color(5., 55.), RED);
        }
    }

    #[test]
    fn the_keyboard_goes_past_one_that_is_disabled() {
        let mut window = window();
        let boxes = |disabled: bool| {
            Json::Array(
                [2, 3, 4]
                    .map(|id| {
                        let off = disabled && id == 3;

                        json!(["props", id, { "events": ["focus", "change"], "disabled": off }])
                    })
                    .to_vec(),
            )
        };

        window.commit(Json::Array(
            [2, 3, 4]
                .map(|id| {
                    node(
                        id,
                        "test.box",
                        WINDOW,
                        json!({ "style": [square(20., "#ff0000")] }),
                    )
                })
                .concat(),
        ));
        window.commit(boxes(true));
        window.key("tab");
        window.key("tab");
        assert_eq!(types(&mut window), ["2 focus", "4 focus"]);
        window.key("shift-tab");
        assert_eq!(types(&mut window), ["2 focus"]);

        // It is back in its place with that, and by then what is pressed in it is told.
        window.commit(boxes(false));
        window.key("tab");
        assert_eq!(types(&mut window), ["3 focus"]);
    }

    #[test]
    fn a_disabled_one_tells_nothing_of_what_its_package_hears() {
        let mut window = window();
        let props = |disabled: bool| {
            json!({
                "events": ["change", "click", "focus", "blur"],
                "disabled": disabled,
                "style": [square(50., "#ffffff")],
            })
        };

        window.commit(Json::Array(node(2, "test.box", WINDOW, props(true))));
        window.press(25., 25., MouseButton::Left);
        assert!(window.heard().is_empty());
        window.commit(json!([["props", 2, props(false)]]));
        window.press(25., 25., MouseButton::Left);
        assert_eq!(types(&mut window), ["2 focus", "2 click", "2 change"]);
    }

    #[test]
    fn the_keyboard_is_not_lost_with_what_a_package_no_longer_draws() {
        let mut window = window();
        let fold = |open: bool| json!({ "events": ["focus", "blur"], "open": open });

        window.commit(Json::Array(
            [
                node(2, "test.fold", WINDOW, fold(true)),
                node(
                    3,
                    "view",
                    2,
                    json!({ "events": ["focus", "blur"], "focusable": true }),
                ),
                node(4, "test.box", WINDOW, json!({ "events": ["focus"] })),
            ]
            .concat(),
        ));

        // On what is inside it as it closes, and then on itself.
        for on in [3, 2] {
            window.call("focus", json!({ "id": on, "focus": true }));
            assert_eq!(types(&mut window), [format!("{on} focus")]);
            window.commit(json!([["props", 2, fold(false)]]));
            assert_eq!(types(&mut window), [format!("{on} blur")]);
            window.key("tab");
            assert_eq!(types(&mut window), ["4 focus"]);
            window.commit(json!([["props", 2, fold(true)]]));
        }
    }

    #[test]
    fn what_a_component_makes_for_a_part_has_the_keyboard() {
        let mut window = window();
        let part = |state: &str| {
            json!({
                "events": ["focus", "blur"],
                "style": [square(20., "#ffffff"), color(state, "#ff0000")],
            })
        };

        window.commit(Json::Array(
            [
                node(2, "test.parts", WINDOW, json!({})),
                node(3, "test.part", 2, part("focus")),
                node(4, "test.part", 2, part("focus")),
                // This is none of what is inside.
                node(5, "tooltip", 2, json!({})),
                node(6, "test.alone", WINDOW, part("focusVisible")),
            ]
            .concat(),
        ));
        window.key("tab");
        assert_eq!(types(&mut window), ["3 focus"]);
        window.call("focus", json!({ "id": 4, "focus": true }));
        assert_eq!(types(&mut window), ["3 blur", "4 focus"]);

        if window.color(10., 10.).is_some() {
            assert_eq!(window.color(10., 30.), RED);
            // GPUI knows what has it where the host was not told.
            window.key("tab");
            assert_eq!(window.color(10., 30.), Some([255, 255, 255]));
            assert_eq!(window.color(10., 50.), RED);
        }
    }

    #[test]
    fn what_a_package_moves_the_keyboard_to_comes_into_view() {
        let mut window = window();
        let row = || {
            json!({ "style": [{ "d": {
                "size": { "width": "50px", "height": "50px" },
                "flex_shrink": 0.0,
            } }] })
        };

        window.commit(Json::Array(
            [
                node(
                    2,
                    "view",
                    WINDOW,
                    json!({ "events": ["scroll"], "style": [{ "d": {
                        "size": { "width": "50px", "height": "50px" },
                        "overflow": { "y": "Scroll" },
                    } }] }),
                ),
                node(3, "test.box", 2, row()),
                node(4, "test.box", 2, row()),
            ]
            .concat(),
        ));
        window.key("tab");
        assert!(window.heard().is_empty());
        window.key("down");
        assert_eq!(types(&mut window), ["2 scroll"]);
        // The same by a ref, back to the first, with no key having been the last thing done.
        window.hover(80., 80.);
        window.call("focus", json!({ "id": 3, "focus": true }));
        assert_eq!(types(&mut window), ["2 scroll"]);
    }

    #[test]
    fn a_press_on_what_takes_the_keyboard_does_not_move_the_window() {
        let mut window = window();

        window.commit(Json::Array(
            [
                node(2, "view", WINDOW, json!({ "dragWindow": true })),
                node(
                    3,
                    "test.box",
                    2,
                    json!({ "events": ["change"], "style": [square(50., "#ffffff")] }),
                ),
            ]
            .concat(),
        ));
        // GPUI's window for tests panics when it is moved.
        window.press(25., 25., MouseButton::Left);
        assert_eq!(types(&mut window), ["3 change"]);
    }

    #[test]
    fn what_a_package_draws_is_no_menu_of_the_apps() {
        let mut window = window();
        let mut state = window.host.state.borrow_mut();
        let mut asked = |id: u32, draw: Option<Draw>| {
            state
                .draws
                .extend(draw.map(|draw| ("test.menu".to_owned(), draw)));
            state.commit(Json::Array(node(id, "test.menu", WINDOW, json!({}))));
            !std::mem::take(&mut state.effects).is_empty()
        };

        assert_eq!([asked(2, None), asked(3, Some(whole))], [true, false]);
        drop(state);
        window.draw();
    }

    #[test]
    fn what_a_package_draws_moves_scrolls_and_is_dragged() {
        let mut window = window();
        let motion = json!({
            "duration": 1000,
            "from": { "background": "#ff0000" },
            "to": { "background": "#0000ff" },
        });
        let scrolls = json!({
            "events": ["layout", "scroll", "dragStart"],
            "drag": true,
            "style": [{ "d": {
                "size": { "width": "50px", "height": "50px" },
                "overflow": { "y": "Scroll" },
            } }],
        });

        window.commit(Json::Array(
            [
                node(2, "test.box", WINDOW, scrolls),
                node(
                    3,
                    "test.box",
                    2,
                    json!({
                        "animation": [motion],
                        "style": [{ "d": {
                            "size": { "width": "50px", "height": "50px" },
                            "flex_shrink": 0.0,
                        } }],
                    }),
                ),
                node(
                    4,
                    "test.field",
                    2,
                    json!({ "style": [{ "d": {
                    "size": { "width": "50px", "height": "50px" },
                    "flex_shrink": 0.0,
                    "background": "#00ff00",
                } }] }),
                ),
            ]
            .concat(),
        ));

        let laid = window.heard();

        assert_eq!(laid[0]["type"], "layout", "{laid:?}");
        assert_eq!(laid[0]["height"], 50.);

        let drawn = window.color(25., 25.).is_some();

        if drawn {
            assert_eq!(window.color(25., 25.), RED);
            window.wait(2000);
            assert_eq!(window.color(25., 25.), BLUE);
        }

        // `ref.scrollIntoView()`.
        window.call("scroll", json!({ "id": 4, "show": true }));
        window.draw();
        assert!(types(&mut window).contains(&"2 scroll".to_owned()));

        if drawn {
            assert_eq!(window.color(25., 25.), GREEN);
        }

        // And back to a part of the other, by where that is now.
        window.update(|window, cx| {
            let part = Bounds::new(crate::harness::at(0., -50.), gpui::size(px(50.), px(20.)));

            Node::find(&json!(3), cx).unwrap().reveal(part, window, cx);
        });
        window.draw();
        assert!(types(&mut window).contains(&"2 scroll".to_owned()));

        if drawn {
            assert_eq!(window.color(25., 25.), BLUE);
        }

        window.input(gpui::MouseDownEvent {
            position: crate::harness::at(40., 40.),
            modifiers: gpui::Modifiers::default(),
            button: MouseButton::Left,
            click_count: 1,
            first_mouse: false,
        });
        window.input(gpui::MouseMoveEvent {
            position: crate::harness::at(60., 60.),
            modifiers: gpui::Modifiers::default(),
            pressed_button: Some(MouseButton::Left),
        });
        assert!(types(&mut window).contains(&"2 dragStart".to_owned()));
    }

    #[test]
    fn a_package_can_draw_what_is_inside_later() {
        let mut window = window();

        window.commit(Json::Array(
            [
                node(
                    2,
                    "test.late",
                    WINDOW,
                    json!({ "style": [
                    square(20., "#ff0000"),
                    color("focusWithin", "#0000ff"),
                ] }),
                ),
                // Over the view that comes after it.
                node(
                    3,
                    "view",
                    2,
                    json!({ "focusable": true, "style": [
                    { "d": { "margin": { "top": "20px" } } },
                    square(20., "#00ff00"),
                ] }),
                ),
                node(
                    4,
                    "view",
                    WINDOW,
                    json!({ "style": [square(50., "#ff0000")] }),
                ),
            ]
            .concat(),
        ));

        if window.color(5., 5.).is_some() {
            assert_eq!(window.color(5., 30.), GREEN);
            window.key("tab");
            assert_eq!(window.color(5., 5.), BLUE);
        }
    }

    #[test]
    fn what_floats_in_what_a_package_puts_over_the_window_is_over_that() {
        let mut window = window();
        let boxed = |size: f32, color: &str| json!({ "style": [square(size, color)] });
        let mut floats = boxed(10., "#00ff00");

        floats["deferred"] = json!(1);
        window.commit(Json::Array(
            [
                node(2, "test.late", WINDOW, json!({ "over": 100 })),
                node(3, "view", 2, boxed(40., "#ff0000")),
                node(4, "anchored", 3, boxed(20., "#0000ff")),
                node(5, "view", 4, floats),
                // This is over the window too, and not as far.
                node(
                    6,
                    "view",
                    WINDOW,
                    json!({ "deferred": 9, "style": [square(50., "#00ff00")] }),
                ),
            ]
            .concat(),
        ));

        if window.color(5., 5.).is_some() {
            let at = [5., 15., 30., 45.].map(|at| window.color(at, at));

            assert_eq!(at, [GREEN, BLUE, RED, GREEN]);
        }
    }

    #[test]
    fn what_a_package_puts_over_the_window_tells_its_own_size() {
        let mut window = window();
        let props = json!({ "events": ["layout"], "style": [square(20., "#ff0000")] });

        window.commit(node(2, "test.over", WINDOW, props).into());

        let heard = window.heard();

        assert_eq!(heard.len(), 1, "{heard:?}");
        assert_eq!(heard[0]["width"], 20.);
    }

    #[test]
    fn a_press_anywhere_in_an_anchored_is_inside_what_that_is_in() {
        let mut window = window();
        let floats = json!({ "position": { "x": 50, "y": 50 }, "style": [square(20., "#ff0000")] });

        window.commit(Json::Array(
            [
                node(2, "test.box", WINDOW, json!({})),
                node(3, "anchored", 2, floats),
            ]
            .concat(),
        ));

        for (at, inside) in [(60., true), (90., false)] {
            window.press(at, at, MouseButton::Left);
            window.update(|_, cx| {
                for (id, inside) in [(2, inside), (3, false)] {
                    let node = Node::find(&json!(id), cx).unwrap();

                    assert_eq!(node.pressed_inside(cx), inside, "{id} at {at}");
                }
            });
        }
    }

    #[test]
    fn a_node_from_before_a_reload_is_no_node() {
        let mut window = window();
        let made = || {
            Json::Array(
                [
                    json!(["create", WINDOW, "window"]),
                    json!(["props", WINDOW, {}]),
                    json!(["append", tree::ROOT, WINDOW]),
                ]
                .into_iter()
                .chain(node(
                    2,
                    "test.box",
                    WINDOW,
                    json!({ "events": ["change"], "on": true }),
                ))
                .collect(),
            )
        };

        window.commit(made());

        let old = LAST.get().unwrap();
        let kept = KEPT.with_borrow(Weak::clone);

        assert!(window.update(|_, cx| old.flag("on", cx)));
        assert!(kept.upgrade().is_some());

        window.reload(made());

        let new = LAST.get().unwrap();

        // The same id, in the same window, and nothing of the old one's.
        assert_eq!(old.id(), new.id());
        assert_ne!(old, new);
        assert!(kept.upgrade().is_none());
        assert_eq!(FIRST.get(), Some(new));
        window.heard();

        let told = |window: &mut Harness, node: Node| {
            window.update(|window, cx| {
                node.send("change", Json::Null, cx);
                assert_eq!(node.window(cx).is_some(), node == new);
                // Nothing is drawn outside of a frame, which the old one does not come to.
                assert!(node == new || node.draw(window, cx).is_none());
            });
            types(window)
        };

        assert!(told(&mut window, old).is_empty());
        assert_eq!(told(&mut window, new), ["2 change"]);
    }

    #[test]
    fn what_a_package_keeps_goes_with_its_node() {
        let mut window = window();

        window.commit(Json::Array(
            [
                node(
                    2,
                    "view",
                    WINDOW,
                    json!({ "style": [
                    square(50., "#ff0000"),
                    color("focusWithin", "#0000ff"),
                ] }),
                ),
                node(3, "test.box", 2, json!({ "events": ["change", "blur"] })),
            ]
            .concat(),
        ));

        let node = LAST.get().unwrap();
        let kept = KEPT.with_borrow(Weak::clone);

        window.key("tab");
        assert!(kept.upgrade().is_some());
        window.commit(json!([["remove", 2, 3]]));
        assert!(kept.upgrade().is_none());
        window.heard();
        window.update(|_, cx| node.send("change", Json::Null, cx));
        assert!(window.heard().is_empty());

        if window.color(25., 25.).is_some() {
            assert_eq!(window.color(25., 25.), RED);
        }

        // The keyboard is not lost with it.
        window.commit(Json::Array(self::node(
            4,
            "test.box",
            2,
            json!({ "events": ["focus"] }),
        )));
        window.key("tab");
        assert_eq!(types(&mut window), ["4 focus"]);
    }

    #[test]
    fn an_image_a_package_asks_for_is_kept_for_as_long_as_its_node_shows_it() {
        let mut window = window();
        let shown = |window: &Harness| {
            let images = window.host.state.borrow().images();
            let mut shown: Vec<_> = images
                .iter()
                .map(|(source, _)| match source {
                    Resource::Path(path) => path.to_str().unwrap().to_owned(),
                    _ => unreachable!(),
                })
                .collect();

            shown.sort();
            shown
        };

        window.commit(Json::Array(
            [
                node(2, "test.picture", WINDOW, json!({ "src": "a.png" })),
                node(3, "test.picture", WINDOW, json!({ "src": "b.png" })),
            ]
            .concat(),
        ));
        assert_eq!(shown(&window), ["a.png", "b.png"]);

        // One that is not drawn in a frame still has it, as an `<Image>` out of view does.
        window.commit(json!([["hidden", 3, true]]));
        window.draw();
        assert_eq!(shown(&window), ["a.png", "b.png"]);

        // Another in its place, then none, and then no node.
        window.commit(json!([["props", 2, { "src": "c.png" }]]));
        assert_eq!(shown(&window), ["b.png", "c.png"]);
        window.commit(json!([["props", 2, {}]]));
        assert_eq!(shown(&window), ["b.png"]);
        window.commit(json!([["remove", WINDOW, 3]]));
        assert!(shown(&window).is_empty());
    }

    #[test]
    fn each_window_has_its_own_nodes() {
        let mut window = window();
        let other = WINDOW + 10;

        window.commit(Json::Array(
            [
                vec![
                    json!(["create", other, "window"]),
                    json!(["props", other, {}]),
                    json!(["append", tree::ROOT, other]),
                ],
                node(2, "test.box", WINDOW, json!({ "events": ["focus"] })),
                node(3, "test.box", other, json!({ "events": ["focus"] })),
            ]
            .concat(),
        ));

        // The window the commit asks for is opened here, on no screen.
        window.host.state.borrow_mut().effects.clear();

        let opened = window.open(other, 70.);

        window.heard();
        window.key("tab");
        assert_eq!(types(&mut window), ["2 focus"]);

        let nodes =
            window.update(|_, cx| [2, 3].map(|id| Node::find(&json!(id), cx).unwrap().window(cx)));

        assert_eq!(nodes[1], Some(opened));
        assert_ne!(nodes[0], nodes[1]);

        // What a ref's method does ends in the window its node is in.
        window
            .host
            .run("globalThis.__dispatch = (kind, payload) => { globalThis.answer = payload }; ''");
        window.call(
            "native",
            json!({ "id": 1, "module": "test", "method": "paint", "payload": { "id": 3 } }),
        );

        let answer: Json = serde_json::from_str(&window.host.run("answer")).unwrap();

        assert_eq!(answer["value"], 70.);
    }

    #[test]
    fn what_takes_the_keyboard_as_it_is_made_is_scrolled_to() {
        let mut window = Harness::with(100., 100., &[module]);
        let row = |height: &str| {
            json!([{ "d": {
                "size": { "width": "50px", "height": height },
                "flex_shrink": 0.0,
            } }])
        };

        window.activate();
        window.commit(json!([
            ["create", 2, "view"],
            ["props", 2, { "events": ["scroll"], "style": [{ "d": {
                "size": { "width": "50px", "height": "50px" },
                "overflow": { "y": "Scroll" },
            } }] }],
            ["append", WINDOW, 2],
            ["create", 3, "view"],
            ["props", 3, { "style": row("200px") }],
            ["append", 2, 3],
        ]));
        window.commit(json!([
            ["create", 4, "test.box"],
            ["props", 4, { "events": ["focus"], "autoFocus": true, "style": row("20px") }],
            ["append", 2, 4],
        ]));
        window.wait(600);

        let heard = window.heard();

        assert_eq!(heard.len(), 2, "{heard:?}");
        assert_eq!(heard[0]["type"], "scroll");
        assert_eq!(heard[0]["y"], heard[0]["maxY"]);
        assert_eq!(heard[1]["type"], "focus");
    }

    #[test]
    fn a_view_shows_at_once_that_something_new_in_it_has_taken_the_keyboard() {
        let mut window = Harness::with(100., 100., &[module]);
        let row = |id: u32| {
            [
                json!(["create", id, "view"]),
                json!(["props", id, { "style": [
                    { "d": { "size": { "width": "50px", "height": "50px" }, "background": "#ff0000" } },
                    { "d": { "background": "#0000ff" }, "s": "focusWithin" },
                ] }]),
                json!(["append", WINDOW, id]),
                json!(["create", id + 1, "test.box"]),
                json!(["props", id + 1, { "autoFocus": true }]),
                json!(["append", id, id + 1]),
            ]
        };

        window.activate();
        window.commit(Json::Array(row(2).to_vec()));
        // Only the frames that are asked for from here, and not one the test asks for.
        window
            .host
            .state
            .borrow_mut()
            .commit(Json::Array(row(4).to_vec()));
        window.update(|window, _| window.refresh());
        window.cx.run_until_parked();

        let colors = [window.color(45., 45.), window.color(45., 95.)];

        if colors[0].is_some() {
            assert_eq!(colors, [Some([255, 0, 0]), Some([0, 0, 255])]);
        }
    }

    #[test]
    fn a_package_scrolls_a_view_or_a_list_and_reads_where_it_is() {
        let size = json!({ "width": "100px", "height": "100px" });
        let boxed =
            json!([{ "d": { "size": size, "flex_shrink": 0., "overflow": { "y": "Scroll" } } }]);

        for kind in ["view", "list", "uniform-list"] {
            let mut commit = vec![
                json!(["create", 2, kind]),
                json!(["props", 2, { "count": 3, "estimatedItemHeight": 100, "overdraw": 300, "events": ["scroll"], "style": boxed }]),
                json!(["append", WINDOW, 2]),
            ];

            for index in 0..3 {
                let (row, inside) = (10 + index * 2, 11 + index * 2);

                commit.extend([
                    json!(["create", row, if kind == "view" { "view" } else { "row" }]),
                    json!(["props", row, { "index": index, "style": [{ "d": { "flex_shrink": 0. } }] }]),
                    json!(["create", inside, "view"]),
                    json!(["props", inside, { "style": [{ "d": { "size": size } }] }]),
                    json!(["append", row, inside]),
                    json!(["append", 2, row]),
                ]);
            }

            let mut window = Harness::new(100., 100.);

            window.commit(commit.into());
            window.draw();

            let scrolled = |window: &mut Harness, id: u32| {
                window.update(|_, cx| {
                    let scrolled = Node::find(&json!(id), cx)?.scrolled(cx)?;
                    let [at, max, view] =
                        [scrolled.at.y, scrolled.max.y, scrolled.view.height].map(f32::from);

                    Some([at, max, view])
                })
            };
            let scroll = |window: &mut Harness, to: f32| {
                window.update(|window, cx| {
                    let node = Node::find(&json!(2), cx).unwrap();

                    node.hold(true, cx);
                    node.scroll(point(px(0.), px(to)), window, cx);
                    node.hold(false, cx);
                });

                // JavaScript has heard before the frame.
                let heard = window.heard();

                window.draw();
                heard.iter().any(|event| event["y"] == to.min(200.))
            };

            assert_eq!(scrolled(&mut window, 2), Some([0., 200., 100.]), "{kind}");
            assert_eq!(scrolled(&mut window, 11), None, "{kind}");
            assert!(scroll(&mut window, 50.), "{kind}");
            assert_eq!(scrolled(&mut window, 2), Some([50., 200., 100.]), "{kind}");

            // What is at a place in the window, asked for by something in a row.
            window.update(|window, cx| {
                let below = Bounds::new(point(px(0.), px(100.)), gpui::size(px(10.), px(50.)));

                Node::find(&json!(11), cx)
                    .unwrap()
                    .reveal(below, window, cx);
            });
            window.draw();
            assert_eq!(scrolled(&mut window, 2), Some([100., 200., 100.]), "{kind}");

            // No further than its end.
            assert!(scroll(&mut window, 900.), "{kind}");
            assert_eq!(scrolled(&mut window, 2), Some([200., 200., 100.]), "{kind}");
        }
    }

    /// Draws nothing itself, and adds to every window.
    struct Under;

    impl Module for Under {
        fn name(&self) -> &'static str {
            "under"
        }

        fn elements(&self) -> &'static [(&'static str, Draw)] {
            &[("text", |node, window, cx| {
                let (text, highlights) = node.text(window, cx);

                // As long as the text, and as tall as it has parts of another style.
                node.decorate(column(node), window, cx)
                    .w(px(text.len() as f32))
                    .h(px(highlights.len() as f32 * 10.))
                    .into_any_element()
            })]
        }

        fn root(&self) -> Option<Root> {
            Some(|root, _, _| {
                root.child(div().absolute().size_full().bg(gpui::red()))
                    .on_action(|_: &crate::edit::Copy, _, cx| {
                        cx.write_to_clipboard(gpui::ClipboardItem::new_string("under".to_owned()));
                    })
            })
        }

        fn grip(&self) -> Option<Grip> {
            Some(|| {
                div()
                    .absolute()
                    .size_full()
                    .bg(gpui::blue())
                    .into_any_element()
            })
        }
    }

    #[test]
    fn what_a_package_adds_to_a_window_is_under_what_the_app_draws() {
        let mut window = Harness::with(100., 100., &[module, |_| Box::new(Under)]);
        let bar = |drags: bool| json!({ "dragWindow": drags, "style": [square(40., "#00ff00")] });

        window.activate();
        window.commit(Json::Array(
            [
                node(2, "view", WINDOW, bar(false)),
                node(3, "view", 2, json!({ "style": [square(10., "#ffffff")] })),
            ]
            .concat(),
        ));

        let colors = |window: &mut Harness| {
            [(5., 5.), (30., 30.), (80., 80.)].map(|(x, y)| window.color(x, y))
        };
        let white = Some([255, 255, 255]);
        let drawn = window.color(5., 5.).is_some();

        if drawn {
            assert_eq!(colors(&mut window), [white, GREEN, RED]);
        }

        // A view that drags the window has the grip, under what is in it, which stays in place.
        window.commit(json!([["props", 2, bar(true)]]));

        if drawn {
            assert_eq!(colors(&mut window), [white, BLUE, RED]);
        }

        // It hears what nothing else in the window does.
        window.update(|window, cx| window.dispatch_action(Box::new(crate::edit::Copy), cx));
        assert_eq!(
            window.update(|_, cx| cx.read_from_clipboard().and_then(|item| item.text())),
            Some("under".to_owned())
        );
    }

    #[test]
    fn a_package_has_the_text_in_it_as_one() {
        let mut window = Harness::with(100., 100., &[|_| Box::new(Under)]);

        window.commit(Json::Array(
            [
                node(
                    2,
                    "under.text",
                    WINDOW,
                    json!({ "style": [{ "d": { "background": "#00ff00" } }] }),
                ),
                vec![
                    json!(["create", 3, "raw"]),
                    json!(["text", 3, "x".repeat(20)]),
                ],
                node(
                    4,
                    "paragraph",
                    2,
                    json!({ "style": [{ "d": { "text": { "font_weight": 700 } } }] }),
                ),
                vec![
                    json!(["create", 5, "raw"]),
                    json!(["text", 5, "y".repeat(30)]),
                    json!(["append", 4, 5]),
                    json!(["insert", 2, 3, 4]),
                ],
            ]
            .concat(),
        ));

        if window.color(5., 5.).is_some() {
            assert_eq!(window.color(48., 8.), GREEN);
            assert_eq!(window.color(52., 8.), RED);
            assert_eq!(window.color(48., 12.), RED);
        }
    }
}
