//! What is over the window: a popup placed at something, in `popup.rs`, and a dialog, in
//! `modal.rs`. Here is what the two share: which is in front, what closes one, and where the
//! keyboard goes as it opens and closes.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::{Rc, Weak},
};

use react_gpui::{
    Json, Node,
    gpui::{
        AnyElement, AnyWindowHandle, App, AsyncApp, Bounds, DispatchPhase, Element, ElementId,
        FocusHandle, Global, GlobalElementId, Hitbox, HitboxBehavior, InspectorElementId,
        IntoElement, KeyBinding, KeyDownEvent, Keystroke, LayoutId, MouseButton, MouseDownEvent,
        MouseMoveEvent, NoAction, Pixels, Point, Styled, Subscription, WeakFocusHandle, Window,
        canvas,
    },
    json,
};

use crate::{
    common::{in_field, inside},
    toast,
};

/// The key context of what is in one.
pub const CONTEXT: &str = "UiLayer";

/// How far one is painted over another. An app's own `deferred` is far below this.
const STEP: usize = 1 << 20;

/// GPUI panics at the tenth thing put off inside another. A layer further in than this is painted
/// with the one it is in, which clips it.
const DEEPEST: usize = 7;

#[derive(Default)]
struct Over {
    /// What popups are placed at, by the name both are given.
    places: HashMap<String, Weak<Place>>,
    /// What is open in any window, in the order it opened in.
    open: Vec<Weak<Layer>>,
    _keys: Option<Subscription>,
}

impl Global for Over {}

pub fn start(cx: &mut App) {
    // A tooltip closes by Escape wherever the keyboard is. This hears a key that nothing took.
    let keys = cx.observe_keystrokes(|event, window, cx| {
        if event.action.is_none() {
            escape(&event.keystroke, window, cx);
        }
    });

    cx.set_global(Over {
        _keys: Some(keys),
        ..Default::default()
    });
    // gpui-base binds these in a tree and a select, which would have them before what is in a
    // popup inside one.
    cx.bind_keys(
        [
            "up",
            "down",
            "left",
            "right",
            "shift-up",
            "shift-down",
            "shift-left",
            "shift-right",
            "home",
            "end",
            "pageup",
            "pagedown",
            "enter",
            "space",
            "tab",
            "shift-tab",
            "escape",
            "backspace",
            "delete",
        ]
        .map(|key| KeyBinding::new(key, NoAction, Some(CONTEXT))),
    );
}

/// Where something is in its window, as it was last laid out.
pub struct Place {
    pub node: Node,
    pub bounds: Cell<Bounds<Pixels>>,
    hitbox: RefCell<Option<Hitbox>>,
    hovered: Cell<bool>,
}

impl Place {
    fn new(node: Node) -> Self {
        Self {
            node,
            bounds: Cell::default(),
            hitbox: RefCell::default(),
            hovered: Cell::default(),
        }
    }

    /// The place of a node, for what has the name in the node's `anchor` to find.
    pub fn of(node: Node, cx: &mut App) -> Rc<Self> {
        let place = node.keep(cx, |_| Rc::new(Self::new(node)));

        if let Some(name) = node.prop("anchor", cx).as_str() {
            let places = &mut cx.global_mut::<Over>().places;
            let known = places.get(name).and_then(Weak::upgrade);

            if known.is_none_or(|known| !Rc::ptr_eq(&known, &place)) {
                places.retain(|_, place| place.strong_count() > 0);
                places.insert(name.to_owned(), Rc::downgrade(&place));
            }
        }

        place
    }

    /// The one that has this name, if it is there.
    pub fn named(name: &Json, cx: &App) -> Option<Rc<Self>> {
        cx.global::<Over>().places.get(name.as_str()?)?.upgrade()
    }

    /// Whether the pointer is on it, and on nothing in front of it.
    fn pointed(&self, window: &Window) -> bool {
        self.hitbox
            .borrow()
            .as_ref()
            .is_some_and(|hitbox| hitbox.is_hovered(window))
    }
}

/// Something open over a window. React has the node of one for as long as it is open.
pub struct Layer {
    node: Node,
    window: AnyWindowHandle,
    modal: bool,
    /// What the keyboard is within while it is in here. It is this itself that has it when it is
    /// on nothing in here.
    pub focus: FocusHandle,
    /// What had the keyboard before, and what is to have it if that is gone. It is for one that
    /// takes the keyboard as it opens.
    back: Option<Vec<FocusHandle>>,
    /// How many frames in a row it has been in, as far as two.
    frames: Cell<u8>,
    pub place: Rc<Place>,
    /// How many times GPUI puts it off until later, and how many of those are its own and not of
    /// what it is in. The later one is laid out, the further in front of the pointer it is.
    depth: usize,
    turns: usize,
    /// How far in front it is painted.
    priority: usize,
    _held: Option<Subscription>,
    cx: AsyncApp,
}

/// One that has closed, until the keyboard has been given back.
struct Closed {
    window: AnyWindowHandle,
    focus: FocusHandle,
    back: Vec<FocusHandle>,
}

thread_local! {
    static CLOSED: RefCell<Vec<Closed>> = const { RefCell::new(Vec::new()) };
}

impl Layer {
    /// The layer of a node, which opens as the node is first drawn. A `modal` one is in front of
    /// all that is open by then. One that `takes` the keyboard gives it back as it closes.
    pub fn of(node: Node, modal: bool, takes: bool, window: &mut Window, cx: &mut App) -> Rc<Self> {
        let layer = node.keep(cx, |cx| {
            let open = layers(window, cx);
            let (within, priority) = surroundings(node, &open, cx);
            let below = open.iter().filter(|_| modal);
            let depth = below.clone().map(|layer| layer.depth).max();
            let depth = depth.unwrap_or(0).min(DEEPEST - 1).max(within) + 1;
            let priority = below
                .map(|layer| layer.priority)
                .max()
                .unwrap_or(0)
                .max(priority)
                + STEP;
            let focus = cx.focus_handle();
            let layer = Rc::new(Self {
                node,
                window: window.window_handle(),
                modal,
                back: takes.then(|| back(&open, window, cx)),
                frames: Cell::default(),
                place: Rc::new(Place::new(node)),
                depth,
                turns: if within < DEEPEST { depth - within } else { 0 },
                priority,
                _held: modal.then(|| {
                    window.on_focus_out(&focus, cx, |event, window, cx| {
                        hold(&event.blurred, window, cx);
                    })
                }),
                focus,
                cx: cx.to_async(),
            });
            let open = &mut cx.global_mut::<Over>().open;

            open.retain(|layer| layer.strong_count() > 0);
            open.push(Rc::downgrade(&layer));
            node.raise(priority, cx);
            layer
        });

        if !layer.focus.is_rendered(window) {
            layer.frames.set(0);
        }

        layer
    }

    /// Draws it over the window, once the rest of that has been laid out. `make` is given where
    /// the box is that the node is in.
    pub fn over(
        &self,
        make: impl FnOnce(Bounds<Pixels>, &mut Window, &mut App) -> AnyElement + 'static,
    ) -> AnyElement {
        let (node, turns, priority) = (self.node, self.turns, self.priority);

        canvas(
            move |bounds, window, cx| {
                let mut element = canvas(
                    move |_, window, cx| {
                        let mut element = make(bounds, window, cx);
                        let room = window.viewport_size().into();

                        element.prepaint_as_root(Point::default(), room, window, cx);
                        // After what is in it has asked for the keyboard, if anything has.
                        window.defer(cx, move |window, cx| enter(node, window, cx));
                        element
                    },
                    |_, mut element, window, cx| element.paint(window, cx),
                )
                .into_any_element();

                for _ in 0..turns {
                    element = node.defer(element, priority, cx);
                }

                let room = window.viewport_size().into();

                element.prepaint_as_root(bounds.origin, room, window, cx);
                element
            },
            |_, mut element, window, cx| element.paint(window, cx),
        )
        .absolute()
        .top_0()
        .left_0()
        .size_full()
        .into_any_element()
    }
}

/// The keyboard is given back once React is done, and by then a dialog may have opened that takes
/// it. Dropping this is how a package hears that a node is gone.
impl Drop for Layer {
    fn drop(&mut self) {
        let Some(back) = self.back.take() else {
            return;
        };
        let window = self.window;

        CLOSED.with_borrow_mut(|closed| {
            closed.push(Closed {
                window,
                focus: self.focus.clone(),
                back,
            });
        });
        self.cx
            .spawn(async move |cx| {
                cx.update(|cx| {
                    let given = window.update(cx, |_, window, cx| give_back(window, cx));

                    if given.is_err() {
                        // The window has gone too.
                        CLOSED.with_borrow_mut(|closed| closed.retain(|it| it.window != window));
                    }
                });
            })
            .detach();
    }
}

/// What React has open in a window, the last one opened at the end.
fn layers(window: &Window, cx: &App) -> Vec<Rc<Layer>> {
    cx.global::<Over>()
        .open
        .iter()
        .filter_map(Weak::upgrade)
        .filter(|layer| layer.window == window.window_handle())
        .collect()
}

/// Those that show. One in something that React hides, as `<Suspense>` does while it waits, does
/// not, and neither closes nor holds the keyboard.
fn open(window: &Window, cx: &App) -> Vec<Rc<Layer>> {
    let mut layers = layers(window, cx);

    layers.retain(|layer| layer.focus.is_rendered(window));
    layers
}

/// How many times what a node is in is put off, and how far in front that is painted.
fn surroundings(node: Node, open: &[Rc<Layer>], cx: &App) -> (usize, usize) {
    let mut around = node.parent(cx);
    let mut depth = 0;

    while let Some(parent) = around {
        if let Some(layer) = open.iter().find(|layer| layer.node == parent) {
            return (layer.depth + depth, layer.priority);
        }

        // The host puts these off too.
        if parent.is("anchored", cx) || parent.prop("deferred", cx).is_u64() {
            depth += 1;
        } else if parent.is("ui.toast-stack", cx) {
            depth += toast::TURNS;
        }

        around = parent.parent(cx);
    }

    (depth, 0)
}

/// Whether nothing is said to have the keyboard: it is with the window, which takes it when
/// nothing else has it and is before every `tabIndex`, or with a layer that has it likewise.
fn idle(focus: &FocusHandle, open: &[Rc<Layer>]) -> bool {
    focus.tab_index == isize::MIN || open.iter().any(|layer| layer.focus == *focus)
}

/// What is to have the keyboard after a layer that opens now: what has it, and then what was to
/// have it after the layer that is in.
fn back(open: &[Rc<Layer>], window: &Window, cx: &App) -> Vec<FocusHandle> {
    let focused = window.focused(cx).filter(|focus| !idle(focus, &[]));

    CLOSED.with_borrow(|closed| {
        // One may have closed as this one opened, and what had the keyboard gone with it.
        let mut closed = closed
            .iter()
            .rev()
            .filter(|closed| closed.window == window.window_handle())
            .map(|closed| (&closed.focus, &closed.back));
        let open = open
            .iter()
            .rev()
            .filter_map(|layer| Some((&layer.focus, layer.back.as_ref()?)));
        let around = match &focused {
            Some(focused) => closed
                .chain(open)
                .find(|(focus, _)| focus.contains(focused, window)),
            None => closed.next(),
        };
        let around = around.map(|(_, back)| back.clone());

        focused
            .into_iter()
            .chain(around.into_iter().flatten())
            .collect()
    })
}

/// Gives the keyboard to the first thing in a layer that has just come, unless something in it has
/// taken it. That is after its second frame: radios and tabs say only then which of them is a stop.
fn enter(node: Node, window: &mut Window, cx: &mut App) {
    let open = open(window, cx);
    let Some(layer) = open
        .iter()
        .find(|layer| layer.node == node && layer.back.is_some())
    else {
        return;
    };
    let frames = layer.frames.get();
    layer.frames.set(2.min(frames + 1));

    if frames == 0 {
        window.refresh();
    } else if frames == 1 && !layer.focus.contains_focused(window, cx) {
        window.blur(cx);

        if !step(
            true,
            |at, window| within(&layer.focus, at, window),
            window,
            cx,
        ) {
            window.focus(&layer.focus, cx);
        }
    }
}

/// Keeps the keyboard in the dialog in front, where it was: a press may have taken it, or the app
/// have given it to something behind. It is with the dialog itself if what had it has gone.
fn hold(had: &WeakFocusHandle, window: &mut Window, cx: &mut App) {
    let open = open(window, cx);

    if let Some(layer) = open.iter().rev().find(|layer| layer.modal)
        && layer.frames.get() == 2
        && !layer.focus.contains_focused(window, cx)
    {
        let had = had
            .upgrade()
            .filter(|had| layer.focus.contains(had, window));

        window.focus(had.as_ref().unwrap_or(&layer.focus), cx);
        // A frame has just been drawn, and GPUI draws no other for it.
        window.defer(cx, |window, _| window.refresh());
    }
}

/// Gives the keyboard back after the layers that have closed, if nothing else has it by now.
fn give_back(window: &mut Window, cx: &mut App) {
    let here = window.window_handle();
    let closed: Vec<_> =
        CLOSED.with_borrow_mut(|closed| closed.extract_if(.., |it| it.window == here).collect());
    let open = open(window, cx);
    let gone = |focus: &FocusHandle| {
        !focus.is_rendered(window) || closed.iter().any(|it| it.focus.contains(focus, window))
    };
    let kept = window
        .focused(cx)
        .is_some_and(|focus| !gone(&focus) && !idle(&focus, &open));

    if closed.is_empty() || kept {
        return;
    }

    // Not behind a dialog that is still open.
    let front = open.iter().rev().find(|layer| layer.modal);
    let to = closed
        .iter()
        .rev()
        .flat_map(|it| &it.back)
        .find(|to| !gone(to) && front.is_none_or(|front| front.focus.contains(to, window)))
        .or(front.map(|front| &front.focus));

    if let Some(to) = to {
        window.focus(to, cx);
    }
}

/// Whether something that has the keyboard is in a layer, and is not the layer.
fn within(layer: &FocusHandle, focus: &FocusHandle, window: &Window) -> bool {
    layer != focus && layer.contains(focus, window)
}

/// Moves the keyboard to the next stop that will do, or the one before, all the way round the
/// window. It says whether there is one, and leaves the keyboard anywhere if not.
fn step(
    forward: bool,
    will_do: impl Fn(&FocusHandle, &Window) -> bool,
    window: &mut Window,
    cx: &mut App,
) -> bool {
    let mut seen = Vec::new();

    loop {
        if forward {
            window.focus_next(cx);
        } else {
            window.focus_prev(cx);
        }

        match window.focused(cx) {
            Some(at) if !seen.contains(&at) => {
                if will_do(&at, window) {
                    return true;
                }

                seen.push(at);
            }
            _ => return false,
        }
    }
}

/// Tab in a layer. It goes round in a dialog. From the end of a popup it goes on to what is after
/// the thing that opened it, and from the start back to that, and the popup closes.
fn tab(layer: &Layer, open: &[Rc<Layer>], forward: bool, window: &mut Window, cx: &mut App) {
    if layer.modal {
        if !step(
            forward,
            |at, window| within(&layer.focus, at, window),
            window,
            cx,
        ) {
            window.focus(&layer.focus, cx);
        }

        return;
    }

    if forward {
        window.focus_next(cx);
    } else {
        window.focus_prev(cx);
    }

    if window
        .focused(cx)
        .is_some_and(|at| within(&layer.focus, &at, window))
    {
        return;
    }

    let from = layer
        .back
        .iter()
        .flatten()
        .find(|to| to.is_rendered(window));

    if let Some(from) = from {
        let front = open
            .iter()
            .find(|other| other.modal && inside(layer.node, other.node, cx));
        let will_do = |at: &FocusHandle, window: &Window| {
            !layer.focus.contains(at, window)
                && front.is_none_or(|front| front.focus.contains(at, window))
        };

        window.focus(from, cx);

        if forward && !step(true, will_do, window, cx) {
            window.focus(from, cx);
        }
    }

    close(layer.node, cx);
}

/// Hears the keys that nothing in a layer has taken.
pub fn key(node: Node, event: &KeyDownEvent, window: &mut Window, cx: &mut App) {
    let open = open(window, cx);
    let Some(layer) = open.iter().find(|layer| layer.node == node) else {
        return;
    };
    let Keystroke {
        key,
        key_char,
        modifiers,
    } = &event.keystroke;
    let held = modifiers.control || modifiers.alt || modifiers.platform;

    if escape(&event.keystroke, window, cx) {
        cx.stop_propagation();
    } else if key == "tab" && !held {
        tab(layer, &open, !modifiers.shift, window, cx);
        cx.stop_propagation();
    } else if layer.modal {
        // GPUI types a letter in a field only if nothing has taken its key.
        let types = key_char
            .as_ref()
            .is_some_and(|text| !text.chars().any(char::is_control))
            && in_field(window);
        // Nor does the system go to the next window or close this one if something has.
        let systems = modifiers.platform && key == "`" || modifiers.alt && key == "f4";

        if !types && !systems {
            cx.stop_propagation();
        }
    }
}

/// Closes what is in front, by Escape. It says whether it did.
pub fn escape(key: &Keystroke, window: &Window, cx: &mut App) -> bool {
    let front = open(window, cx).pop().filter(|layer| {
        key.key == "escape" && !key.modifiers.modified() && layer.node.flag("closeOnEscape", cx)
    });

    if let Some(layer) = &front {
        close(layer.node, cx);
    }

    front.is_some()
}

/// Asks the app to close one, which it does by taking it away.
pub fn close(node: Node, cx: &mut App) {
    node.send("change", json!({ "open": false }), cx);
}

/// Closes a popup by a press outside of it.
pub fn pressed_outside(node: Node, event: &MouseDownEvent, window: &mut Window, cx: &mut App) {
    // The trigger closes it by its own click, and would open it again.
    let trigger = Place::named(&node.prop("anchor", cx), cx).filter(|trigger| {
        event.button == MouseButton::Left
            && trigger.pointed(window)
            && !trigger.node.flag("disabled", cx)
    });
    // What was opened from inside it is not outside of it, and what is behind a dialog is not
    // pressed at all.
    let taken = open(window, cx)
        .iter()
        .skip_while(|layer| layer.node != node)
        .skip(1)
        .any(|layer| {
            layer.modal
                || inside(layer.node, node, cx)
                    && layer.place.bounds.get().contains(&event.position)
        });

    if trigger.is_none() && !taken {
        // Once the press has been heard: a menu of the app's that is inside it has a place of its
        // own in the window, and only what is pressed there says that it was.
        cx.defer(move |cx| {
            if !node.pressed_inside(cx) {
                close(node, cx);
            }
        });
    }
}

/// Whether the keyboard is in a layer that was opened from inside a node. The keys that move it
/// between what is in the node are not for the node then.
pub fn focused_in(node: Node, window: &Window, cx: &App) -> bool {
    open(window, cx)
        .iter()
        .any(|layer| inside(layer.node, node, cx) && layer.focus.contains_focused(window, cx))
}

/// Whether a dialog is open in front of a node.
pub fn behind(node: Node, window: &Window, cx: &App) -> bool {
    open(window, cx)
        .iter()
        .any(|layer| layer.modal && !inside(node, layer.node, cx))
}

/// Whether a node is in something that is open.
pub fn around(node: Node, window: &Window, cx: &App) -> bool {
    open(window, cx)
        .iter()
        .any(|layer| inside(node, layer.node, cx))
}

/// Whether something that was opened from inside a layer is open.
fn holds(node: Node, window: &Window, cx: &App) -> bool {
    let open = open(window, cx);

    open.iter().any(|layer| layer.node == node)
        && open
            .iter()
            .any(|layer| layer.node != node && inside(layer.node, node, cx))
}

/// Whether a press outside closes something that was opened from inside a layer.
pub fn closes_first(node: Node, window: &Window, cx: &App) -> bool {
    open(window, cx).iter().any(|layer| {
        layer.node != node
            && layer.node.flag("closeOnPressOutside", cx)
            && inside(layer.node, node, cx)
    })
}

/// Whether a popup with this flag is open in a window.
pub fn shows(flag: &str, window: &Window, cx: &App) -> bool {
    open(window, cx)
        .iter()
        .any(|layer| layer.node.flag(flag, cx))
}

/// Something that hears the pointer come and go.
pub type Hovered = Rc<dyn Fn(bool, &mut Window, &mut App)>;

/// An element as it is, that says where it is.
pub struct Placed {
    pub element: AnyElement,
    pub place: Rc<Place>,
    /// What the keyboard is within while it is in the element. A press does not give it this.
    pub focus: Option<FocusHandle>,
    pub hovered: Option<Hovered>,
}

impl Element for Placed {
    type RequestLayoutState = ();
    type PrepaintState = Hitbox;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        (self.element.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Hitbox {
        if let Some(focus) = &self.focus {
            window.set_focus_handle(focus, cx);
        }

        self.element.prepaint(window, cx);

        // In front of what is in it, some of which may take the pointer.
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::Normal);

        self.place.bounds.set(bounds);
        self.place.hitbox.replace(Some(hitbox.clone()));
        hitbox
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        (): &mut (),
        hitbox: &mut Hitbox,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.element.paint(window, cx);

        let Some(hovered) = self.hovered.take() else {
            return;
        };
        let place = self.place.clone();
        let hitbox = hitbox.clone();
        let on = {
            let place = place.clone();

            move |window: &Window, cx: &App| {
                // A drag that goes over it is not for it, and GPUI has nothing under the pointer
                // once a key is pressed.
                if cx.has_active_drag() || window.last_input_was_keyboard() {
                    place.hovered.get()
                } else {
                    hitbox.is_hovered(window) || holds(place.node, window, cx)
                }
            }
        };
        let now = on(window, cx);
        let moved = now != place.hovered.get();
        let tell = move |on: bool, window: &mut Window, cx: &mut App| {
            if place.hovered.replace(on) != on {
                hovered(on, window, cx);
            }
        };

        // It came under the pointer, or went from it, with the pointer where it was.
        if moved {
            let tell = tell.clone();

            window.defer(cx, move |window, cx| tell(now, window, cx));
        }

        window.on_mouse_event(move |_: &MouseMoveEvent, phase, window, cx| {
            if phase == DispatchPhase::Bubble {
                tell(on(window, cx), window, cx);
            }
        });
    }
}

#[cfg(test)]
pub mod tests {
    use std::slice::from_ref;

    use react_gpui::{
        Json,
        gpui::{MouseButton, MouseDownEvent, MouseMoveEvent},
        harness::{Harness, WINDOW, at},
        json,
    };

    use crate::common::tests::{node, told, window};

    pub const RED: &str = "#ff0000";
    pub const GREEN: &str = "#00ff00";
    pub const BLUE: &str = "#0000ff";

    /// Props with more of them.
    pub fn with(mut props: Json, more: Json) -> Json {
        let Json::Object(more) = more else {
            unreachable!();
        };

        props.as_object_mut().unwrap().extend(more);
        props
    }

    /// The props of a box of this size and colour, that hears these events.
    pub fn sized([width, height]: [f32; 2], color: &str, events: &[&str]) -> Json {
        json!({
            "events": events,
            "style": [{ "d": {
                "size": { "width": format!("{width}px"), "height": format!("{height}px") },
                "flex_shrink": 0.0,
                "background": color,
            } }],
        })
    }

    /// The same at a place in the window, whatever else is there.
    pub fn boxed([x, y]: [f32; 2], size: [f32; 2], color: &str, events: &[&str]) -> Json {
        let mut props = sized(size, color, events);
        let style = &mut props["style"][0]["d"];

        style["position"] = json!("Absolute");
        style["inset"] = json!({ "left": format!("{x}px"), "top": format!("{y}px") });
        props
    }

    /// Something that opens, as React has it: a trigger, and what is there while it is open.
    #[derive(Clone)]
    pub struct Opens {
        trigger: u32,
        parent: u32,
        props: Json,
        shown: Vec<Vec<Json>>,
    }

    impl Opens {
        /// A trigger with an odd id, and what it opens, which has the next one and is of this
        /// kind and green, in the same thing as the trigger.
        pub fn new(kind: &str, trigger: u32, parent: u32, props: Json, more: Json) -> Self {
            let anchor = json!({ "anchor": trigger.to_string() });
            let popup = json!({
                "closeOnEscape": true,
                "closeOnPressOutside": true,
                "takesKeyboard": true,
            });
            let popup = with(sized([60., 40.], GREEN, &["change"]), popup);
            let popup = with(with(popup, anchor.clone()), more);

            Self {
                trigger,
                parent,
                props: with(props, anchor),
                shown: vec![node(trigger + 1, kind, parent, &popup)],
            }
        }

        /// With this in what it opens.
        pub fn holds(mut self, nodes: impl IntoIterator<Item = Vec<Json>>) -> Self {
            self.shown.extend(nodes);
            self
        }

        fn json(&self) -> Json {
            json!({
                "trigger": self.trigger,
                "popup": self.trigger + 1,
                "props": self.props,
                "open": self.shown.concat(),
                "close": [["remove", self.parent, self.trigger + 1]],
            })
        }
    }

    /// A button at a place that opens a popover, 60 by 40 and under it.
    pub fn popover(trigger: u32, parent: u32, at: [f32; 2]) -> Opens {
        let props = boxed(at, [50., 20.], RED, &["change", "focus"]);

        Opens::new("ui.popup", trigger, parent, props, json!({}))
    }

    /// A button at a place that opens a dialog, 60 by 40 and in the middle of the window.
    pub fn dialog(trigger: u32, parent: u32, at: [f32; 2]) -> Opens {
        let props = boxed(at, [50., 20.], RED, &["change", "focus"]);

        Opens::new("ui.modal", trigger, parent, props, json!({}))
    }

    /// Something that has the keyboard, 20 by 10 and blue.
    pub fn stop(id: u32, parent: u32) -> Vec<Json> {
        let props = sized([20., 10.], BLUE, &["click", "focus"]);

        node(id, "ui.button", parent, &props)
    }

    /// The trigger of each of these, to put in a window.
    pub fn triggers(opens: &[Opens]) -> Vec<Vec<Json>> {
        let trigger = |it: &Opens| {
            let hovers = it.props.get("openDelay").is_some();
            let kind = if hovers {
                "ui.hover-trigger"
            } else {
                "ui.trigger"
            };

            node(it.trigger, kind, it.parent, &it.props)
        };

        opens.iter().map(trigger).collect()
    }

    /// A window with these nodes in it, in which React opens and closes what it is told to.
    pub fn answers(nodes: Vec<Vec<Json>>, opens: &[Opens]) -> Harness {
        let mut window = window(nodes);
        let opens: Json = opens.iter().map(Opens::json).collect();

        window.run(&format!(
            "globalThis.opens = {opens};
             const hear = __dispatch;
             const commit = (...commands) => __host('commit', JSON.stringify(commands));
             globalThis.turn = (popup, open) => {{
                 const it = opens.find((it) => it.popup === popup);
                 if (it.shown === open) return '';
                 it.shown = open;
                 commit(
                     ...(open ? it.open : it.close),
                     ['props', it.trigger, {{ ...it.props, open }}],
                 );
                 return '';
             }};
             globalThis.__dispatch = (kind, payload) => {{
                 hear(kind, payload);
                 if (kind !== 'event') return;
                 for (const {{ id, type, sent }} of [JSON.parse(payload)].flat()) {{
                     const it = opens.find((it) => it.trigger === id || it.popup === id);
                     if (it && type === 'change') turn(it.popup, sent.open);
                 }}
             }}; ''"
        ));
        window
    }

    /// Opens or closes one as the app does by itself.
    pub fn turn(window: &mut Harness, popup: u32, open: bool) {
        window.run(&format!("turn({popup}, {open})"));
        window.draw();
        window.draw();
    }

    /// Everything heard but where the keyboard went, once all is drawn.
    pub fn changes(window: &mut Harness) -> Vec<String> {
        window.draw();
        told(window)
            .into_iter()
            .filter(|it| !it.starts_with("focus"))
            .collect()
    }

    /// What the keyboard has come to since this was last asked.
    pub fn focused(window: &mut Harness) -> Vec<String> {
        window.draw();
        told(window)
            .into_iter()
            .filter(|it| it.starts_with("focus"))
            .collect()
    }

    pub fn left(window: &mut Harness, x: f32, y: f32) {
        window.press(x, y, MouseButton::Left);
    }

    /// What shows at each of these places is of its colour, where the system can draw it.
    #[track_caller]
    pub fn shows<const N: usize>(window: &mut Harness, places: [([f32; 2], &str); N]) {
        for ([x, y], color) in places {
            let wanted = [1, 3, 5].map(|at| u8::from_str_radix(&color[at..at + 2], 16).unwrap());

            if let Some(shown) = window.color(x, y) {
                assert_eq!(shown, wanted, "{x} {y}");
            }
        }
    }

    /// Where something open is, and its size.
    pub fn place(window: &mut Harness, popup: u32) -> [f32; 4] {
        window.draw();
        window.update(|window, cx| {
            let open = super::open(window, cx);
            let layer = open
                .iter()
                .find(|layer| layer.node.id() == (popup as usize).into());
            let bounds = layer.unwrap().place.bounds.get();

            [
                bounds.left(),
                bounds.top(),
                bounds.size.width,
                bounds.size.height,
            ]
            .map(f32::from)
        })
    }

    /// GPUI draws what is by the pointer after all that is over the window, and panics at what puts
    /// itself off in there.
    #[test]
    fn what_floats_can_be_in_a_tooltip_and_a_drag_preview() {
        let wide = json!({ "style": [{ "d": { "size": { "width": "60px" } } }] });
        let toast = [
            node(5, "ui.toast-stack", 4, &wide),
            node(6, "ui.toast", 5, &sized([60., 40.], GREEN, &[])),
        ];
        let green = |kind| node(5, kind, 4, &sized([60., 40.], GREEN, &[]));
        let floats = [
            green("ui.popup"),
            green("ui.modal"),
            toast.concat(),
            green("ui.input"),
        ];

        for (floats, by) in floats
            .iter()
            .flat_map(|floats| [(floats, "tooltip"), (floats, "preview")])
        {
            let dragged = with(sized([50., 20.], RED, &[]), json!({ "drag": true }));
            let mut window = window(vec![
                node(2, "view", WINDOW, &dragged),
                node(3, by, 2, &json!({})),
                node(4, "view", 3, &sized([100., 100.], BLUE, &[])),
                floats.clone(),
            ]);

            if by == "tooltip" {
                window.hover(5., 5.);
                window.wait(1000);
            } else {
                window.input(MouseDownEvent {
                    position: at(5., 5.),
                    ..MouseDownEvent::default()
                });

                for to in [10., 60.] {
                    window.input(MouseMoveEvent {
                        position: at(to, to),
                        pressed_button: Some(MouseButton::Left),
                        ..MouseMoveEvent::default()
                    });
                }
            }

            // A toast fades in.
            for _ in 0..20 {
                window.wait(50);
            }

            if window.color(5., 5.).is_some() {
                let mut places = (0..70).map(|at| (at % 10 * 30 + 15, at / 10 * 30 + 15));

                assert!(
                    places.any(|(x, y)| window.color(x as f32, y as f32) == Some([0, 255, 0])),
                    "{floats:?} in a {by}"
                );
            }
        }
    }

    #[test]
    fn the_keyboard_goes_into_one_that_opens_and_back_as_it_closes() {
        for opens in [popover, dialog] {
            let opens = [opens(3, WINDOW, [100., 20.]).holds([stop(10, 4), stop(11, 4)])];
            let mut window = answers([triggers(&opens), vec![stop(5, WINDOW)]].concat(), &opens);

            // By a key.
            window.key("tab");
            window.key("enter");
            assert_eq!(focused(&mut window), ["focus 3", "focus 10"]);
            window.key("escape");
            assert_eq!(focused(&mut window), ["focus 3"]);

            // By a press outside, on nothing.
            window.key("space");
            assert_eq!(focused(&mut window), ["focus 10"]);
            left(&mut window, 290., 190.);
            assert_eq!(focused(&mut window), ["focus 3"]);

            // By the app.
            turn(&mut window, 4, true);
            window.key("tab");
            assert_eq!(focused(&mut window), ["focus 10", "focus 11"]);
            turn(&mut window, 4, false);
            assert_eq!(focused(&mut window), ["focus 3"]);
        }
    }

    #[test]
    fn it_goes_to_a_radio_or_a_tab_that_is_first_in_one() {
        for opens in [popover, dialog] {
            for (group, item) in [("ui.radio-group", "ui.radio"), ("ui.tab-list", "ui.tab")] {
                let item = |id| node(id, item, 20, &sized([10., 10.], BLUE, &["focus"]));
                let group = node(20, group, 4, &json!({}));
                let opens = [opens(3, WINDOW, [100., 20.]).holds([
                    group,
                    item(21),
                    item(22),
                    stop(10, 4),
                ])];
                let mut window = answers(triggers(&opens), &opens);

                window.key("tab");
                window.key("enter");
                assert_eq!(focused(&mut window), ["focus 3", "focus 21"]);
            }
        }
    }

    #[test]
    fn it_goes_to_what_asks_for_it_or_else_to_the_popup() {
        for opens in [popover, dialog] {
            let asks = with(
                sized([20., 10.], BLUE, &["focus"]),
                json!({ "autoFocus": true }),
            );
            let opens = [
                opens(3, WINDOW, [0., 0.]).holds([stop(10, 4), node(11, "ui.input", 4, &asks)]),
                opens(5, WINDOW, [250., 0.]),
            ];
            let mut window = answers(triggers(&opens), &opens);

            left(&mut window, 10., 10.);
            assert_eq!(focused(&mut window), ["focus 3", "focus 11"]);
            window.key("escape");
            told(&mut window);

            // There is nothing in this one. It hears a key itself, and Tab leads nowhere behind it.
            window.run("opens[1].open[1][2].events.push('keyDown'); ''");
            left(&mut window, 260., 10.);
            told(&mut window);
            window.key("a");
            assert_eq!(changes(&mut window).len(), 1);
        }
    }

    #[test]
    fn a_press_on_what_takes_the_keyboard_closes_a_popover_and_leaves_it_there() {
        let opens = [popover(3, WINDOW, [100., 20.]).holds([stop(10, 4)])];
        let mut window = answers([triggers(&opens), vec![stop(5, WINDOW)]].concat(), &opens);

        left(&mut window, 110., 30.);
        told(&mut window);
        // What closes it is heard by what it is on.
        left(&mut window, 5., 5.);
        window.draw();
        assert_eq!(
            told(&mut window),
            ["change 4 {\"open\":false}", "focus 5", "click 5"]
        );
    }

    #[test]
    fn the_keyboard_comes_back_when_all_around_it_goes() {
        for opens in [popover, dialog] {
            let around = node(6, "view", WINDOW, &json!({}));
            let opens = [opens(3, 6, [100., 20.]).holds([stop(10, 4)])];
            let mut window = answers(
                [vec![stop(5, WINDOW), around], triggers(&opens)].concat(),
                &opens,
            );

            window.key("tab");
            turn(&mut window, 4, true);
            assert_eq!(focused(&mut window), ["focus 5", "focus 10"]);
            window.commit(json!([["remove", WINDOW, 6]]));
            assert_eq!(focused(&mut window), ["focus 5"]);
        }
    }

    #[test]
    fn a_dialog_that_opens_as_its_popover_closes_gives_the_keyboard_to_what_opened_that() {
        for at_once in [true, false] {
            let opens = [
                popover(3, WINDOW, [100., 20.]).holds([stop(10, 4)]),
                dialog(5, WINDOW, [200., 20.]).holds([stop(12, 6)]),
            ];
            let mut window = answers(triggers(&opens), &opens);

            left(&mut window, 110., 30.);
            window.run("turn(4, false); turn(6, true)");
            if at_once {
                window.draw();
            }
            window.cx.run_until_parked();
            window.draw();
            told(&mut window);
            window.key("escape");
            assert_eq!(focused(&mut window), ["focus 3"], "{at_once}");
        }
    }

    #[test]
    fn escape_closes_the_innermost_and_no_other() {
        // Each of the two in the other, and in one like it.
        for (outer, inner) in [
            (popover as fn(_, _, _) -> _, popover as fn(_, _, _) -> _),
            (popover, dialog),
            (dialog, popover),
            (dialog, dialog),
        ] {
            let inner = inner(5, 4, [0., 20.]).holds([stop(12, 6)]);
            let outer = outer(3, WINDOW, [100., 20.]).holds(triggers(from_ref(&inner)));
            let around = node(2, "view", WINDOW, &json!({ "events": ["keyDown"] }));
            let opens = [Opens { parent: 2, ..outer }, inner];
            let mut opens = opens;

            opens[0].shown[0][2] = json!(["append", 2, 4]);

            let mut window = answers([vec![around], triggers(&opens[..1])].concat(), &opens);

            turn(&mut window, 4, true);
            turn(&mut window, 6, true);
            told(&mut window);

            window.key("escape");
            assert_eq!(changes(&mut window), ["change 6 {\"open\":false}"]);
            window.key("escape");
            assert_eq!(changes(&mut window), ["change 4 {\"open\":false}"]);
            // And then it is the app's.
            window.key("tab");
            window.key("escape");
            assert!(changes(&mut window)[0].starts_with("keyDown 2"));
        }
    }

    #[test]
    fn one_that_react_hides_neither_closes_nor_holds_the_keyboard() {
        for opens in [popover, dialog] {
            let around = node(6, "view", WINDOW, &json!({}));
            let opens = [opens(3, 6, [100., 20.]).holds([stop(10, 4)])];
            let mut window = answers(
                [vec![stop(5, WINDOW), around], triggers(&opens)].concat(),
                &opens,
            );

            turn(&mut window, 4, true);
            // As `<Suspense>` does, while something in it waits.
            window.commit(json!([["hidden", 6, true]]));
            window.draw();
            told(&mut window);
            window.key("tab");
            window.key("enter");
            window.key("escape");
            left(&mut window, 290., 190.);
            assert_eq!(told(&mut window), ["focus 5", "click 5"]);

            window.commit(json!([["hidden", 6, false]]));
            assert_eq!(focused(&mut window), ["focus 10"]);
            window.key("escape");
            assert_eq!(changes(&mut window), ["change 4 {\"open\":false}"]);
        }
    }

    #[test]
    fn a_press_on_what_hangs_over_its_edge_is_not_outside_it() {
        for opens in [popover, dialog] {
            let hangs = boxed([50., -10.], [20., 20.], BLUE, &["click"]);
            let hangs = node(10, "ui.button", 4, &hangs);
            let opens = [opens(3, WINDOW, [100., 60.]).holds([hangs])];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);

            let [x, y, width, _] = place(&mut window, 4);

            left(&mut window, x + width + 5., y - 5.);
            assert_eq!(changes(&mut window), ["click 10"]);
        }
    }

    #[test]
    fn a_reload_leaves_nothing_of_one_that_was_open() {
        for opens in [popover, dialog] {
            let opens = [opens(3, WINDOW, [100., 20.]).holds([stop(10, 4)])];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);
            window.reload(
                [
                    vec![
                        json!(["create", WINDOW, "window"]),
                        json!(["props", WINDOW, {}]),
                        json!(["append", 0, WINDOW]),
                    ],
                    stop(5, WINDOW),
                ]
                .concat()
                .into(),
            );
            told(&mut window);
            left(&mut window, 5., 5.);
            window.key("escape");
            window.key("enter");
            assert_eq!(told(&mut window), ["focus 5", "click 5", "click 5"]);
        }
    }

    #[test]
    fn one_that_is_open_from_the_start_has_the_keyboard_after_a_reload() {
        // In the window that was there, and in another one for what it cannot be given later.
        for window_props in [json!({}), json!({ "resizable": false })] {
            let opens = [dialog(3, WINDOW, [100., 20.]).holds([stop(10, 4)])];
            let mut window = answers(triggers(&opens), &opens);

            window.reload(
                [
                    vec![
                        json!(["create", WINDOW, "window"]),
                        json!(["props", WINDOW, window_props]),
                        json!(["append", 0, WINDOW]),
                    ],
                    stop(5, WINDOW),
                    opens[0].shown.concat(),
                ]
                .concat()
                .into(),
            );
            window.activate();
            window.key("tab");
            window.key("enter");
            window.key("escape");
            assert_eq!(
                told(&mut window),
                ["click 10", "change 4 {\"open\":false}"],
                "{window_props}"
            );
        }
    }
}
