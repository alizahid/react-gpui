//! Builds GPUI elements from the node tree. This runs every frame a window is dirty, and never
//! calls into JavaScript: styles, breakpoints and hover states are all resolved here.

use std::{
    cell::Cell,
    collections::{BTreeMap, HashMap, btree_map::Entry},
    rc::Rc,
    time::Duration,
};

use gpui::{
    A11ySubtreeBuilder, AccessibleAction, AnyElement, App, Bounds, ClickEvent, Context, Div,
    Element, ElementId, GlobalElementId, Hitbox, InspectorElementId, InteractiveElement,
    InteractiveText, IntoElement, LayoutId, Modifiers, MouseButton, MouseDownEvent, MouseExitEvent,
    MouseMoveEvent, MouseUpEvent, Overflow, ParentElement, Pixels, PlatformInput, Point,
    Refineable, Render, Role, SharedString, Size, Stateful, StatefulInteractiveElement,
    StyleRefinement, Styled, StyledText, WeakFocusHandle, Window, WindowAppearance, accesskit,
    canvas, deferred, div, img, point,
};
use gpui::{
    Anchor, Animation, AnimationExt, AnyView, AppContext, DevicePixels, DispatchPhase,
    DragMoveEvent, Edges, ExternalDragPayload, ExternalPaths, FileDragPaths, FileDropEvent,
    FocusHandle, ImageCacheError, ImageSource, KeyDownEvent, KeyUpEvent, KeyboardClickEvent,
    Keystroke, ObjectFit, ScrollEvent, SpringAnimation, SpringAnimationElement, SpringConfig,
    StyledImage, WindowControlArea, anchored, bounce, ease_in_out, ease_out_quint, heartbeat,
    linear, pulsating_between, px, quadratic,
};
use serde_json::{Value as Json, json};

use crate::{
    Grip, a11y,
    host::{HostHandle, ask, emit},
    images, rows, scroll,
    style::{self, Motion},
    text::{self, Paragraph},
    tree::{Ask, Node, Pseudo, State},
};

/// The root view of one window; `node` is the id of its `<Window>`. A reload gives it another.
pub struct RootView {
    pub node: u32,
    /// What the window was opened with that it cannot be given later: after a reload, a
    /// `<Window>` that asks for something else gets a new window.
    pub opened: Json,
    /// The window's own hold on the keyboard, for when nothing in it has it.
    focus: FocusHandle,
    /// What had it at the last frame.
    focused: Option<WeakFocusHandle>,
}

/// Where a tree of text starts: a window's, a tooltip's, or what a drag shows by the pointer.
#[cfg(not(target_os = "linux"))]
fn rooted() -> Div {
    div()
}

/// On Linux it is given the desktop's font, which is the one a browser uses. GPUI asks for IBM
/// Plex Sans, which few systems have, and what stands in for it has one weight.
#[cfg(target_os = "linux")]
fn rooted() -> Div {
    static FONT: std::sync::OnceLock<Option<SharedString>> = std::sync::OnceLock::new();

    let font = FONT.get_or_init(|| {
        // fontconfig's own answer for the interface font. Without it, GPUI's is left.
        let found = std::process::Command::new("fc-match")
            .args(["--format=%{family[0]}", "system-ui"])
            .output()
            .ok()?;
        let family = String::from_utf8(found.stdout).ok()?;

        (!family.is_empty()).then(|| family.into())
    });

    let root = div();

    match font {
        Some(font) => root.font_family(font.clone()),
        None => root,
    }
}

/// Tells JavaScript the size of the window whose `<Window>` is `node`.
pub fn resized(cx: &mut App, node: u32, size: Size<Pixels>) {
    emit(
        cx,
        "event",
        json!({ "id": node, "type": "resize", "width": f32::from(size.width), "height": f32::from(size.height) }),
    );
}

/// An appearance as the theme a `StyleSheet` style sees.
pub fn theme(appearance: WindowAppearance) -> &'static str {
    match appearance {
        WindowAppearance::Dark | WindowAppearance::VibrantDark => "dark",
        WindowAppearance::Light | WindowAppearance::VibrantLight => "light",
    }
}

/// Tells JavaScript the state of the window whose `<Window>` is `node`: what the styles of a
/// `StyleSheet` can depend on. They are worked out again there, and come back as a commit.
pub fn report(cx: &mut App, node: u32, window: &Window) {
    let size = window.viewport_size();
    let theme = theme(window.appearance());
    let mut event = json!({
        "id": node,
        "type": "runtime",
        "width": f32::from(size.width),
        "height": f32::from(size.height),
        "active": window.is_window_active(),
        "fullscreen": window.is_fullscreen(),
    });

    {
        let host = cx.global::<HostHandle>().0.clone();
        let mut state = host.state.borrow_mut();
        let placed = state
            .nodes
            .get(&node)
            .and_then(|node| node.props.get("trafficLights"));

        event["trafficLights"] = crate::titlebar::traffic_lights(window, placed);

        // While the app forces a theme, macOS gives the windows that one, not the system's.
        if !(cfg!(target_os = "macos") && state.forced) {
            // The next window to open starts from this, until it reports its own.
            state.theme = theme;
            event["theme"] = json!(theme);
        }
    }

    emit(cx, "event", event);
}

impl RootView {
    pub fn new(node: u32, opened: Json, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_window_bounds(window, |view, window, cx| {
            resized(cx, view.node, window.viewport_size());
            report(cx, view.node, window);
        })
        .detach();
        cx.observe_window_appearance(window, |view, window, cx| report(cx, view.node, window))
            .detach();
        cx.observe_window_activation(window, |view, window, cx| report(cx, view.node, window))
            .detach();
        // What had the keyboard is no longer drawn: hidden, or in something that has closed.
        cx.on_focus_lost(window, |view, window, cx| {
            window.focus(&view.focus, cx);
            // That is at the end of a frame, and GPUI draws no other for it.
            window.defer(cx, |window, _| window.refresh());
        })
        .detach();

        Self {
            node,
            opened,
            // First in the order Tab follows, whatever `tabIndex` the stops after it have.
            focus: cx.focus_handle().tab_index(isize::MIN),
            focused: None,
        }
    }
}

impl Render for RootView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let width = f32::from(window.viewport_size().width);

        // GPUI tells nobody that a drag is over, but builds the window again once it is.
        if let Some((id, away)) = state.dragging.get() {
            if cx.has_active_drag() {
                state.dragging.set(Some((id, false)));
            } else if !away {
                state.dragging.set(None);
                cx.defer(move |cx| emit(cx, "event", json!({ "id": id, "type": "dragEnd" })));
            }
        }

        // GPUI sends a key along the path from what has the keyboard up to this element, and to
        // nothing when nothing has it. So the window takes the keyboard itself whenever nothing
        // else does, and Tab from there goes to the first stop.
        if window.focused(cx).is_none() {
            window.focus(&self.focus, cx);
        }

        let focused = window.focused(cx).map(|handle| handle.downgrade());

        // Whoever moves it by a key, Tab or a package's own, what it comes to is to be seen.
        if focused != self.focused && window.last_input_was_keyboard() {
            scroll::follow(window);
        }

        // A press on anything that does not take focus gives the keyboard back to the window,
        // away from whatever had it, as in a browser: GPUI does that for an element with focus.
        // A column, so that a `<View>` with `flex: 1` at the top fills the window.
        let root = rooted()
            .size_full()
            .flex()
            .flex_col()
            .track_focus(&self.focus)
            // Escape calls a drag off. It is heard here before what it would close, as a dialog.
            .capture_key_down(|event, window, cx| {
                let state = cx.global::<HostHandle>().0.state.clone();

                if event.keystroke.key == "escape"
                    && state.borrow().dragging.get().is_some()
                    && cx.stop_active_drag(window)
                {
                    cx.stop_propagation();
                }
            })
            // Tab moves the keyboard on to the next field or focusable view, and Shift-Tab back.
            .on_key_down(|event, window, cx| {
                let Keystroke { key, modifiers, .. } = &event.keystroke;

                if key == "tab" && !(modifiers.control || modifiers.alt || modifiers.platform) {
                    if modifiers.shift {
                        window.focus_prev(cx);
                    } else {
                        window.focus_next(cx);
                    }

                    cx.stop_propagation();
                }
            });

        let Some(node) = state.nodes.get(&self.node) else {
            return root;
        };
        // What `1rem` is, for everything built from here on. Set at each frame, so it follows the
        // prop, and goes back to the default when the prop is taken away.
        let rem = node.props.get("remSize").and_then(Json::as_f64);
        window.set_rem_size(px(rem.unwrap_or(16.) as f32));
        // Parsed by `components.tsx`, like every colour in a style.
        let background = node.props.get("backgroundColor").and_then(style::color);

        // Before what the app draws is made, as a package may find something out here for that.
        let root = state
            .roots
            .iter()
            .fold(root, |root, add| add(root, window, cx));
        let children: Vec<_> = node
            .children
            .iter()
            .filter_map(|&child| build(&state, child, width, window, cx))
            .collect();

        let node = self.node;
        let view = cx.weak_entity();
        // Painted first, so it hears each wheel event before any view does.
        let wheel = canvas(
            |_, _, _| (),
            move |_, (), window, cx| {
                // By now everything is built, what a package draws as it is laid out too.
                scroll::followed(window);
                tell(node, window, cx);

                // Not as the frame begins: what takes the keyboard as it is made has not been
                // moved to by a key, and is left where it is.
                let focused = window.focused(cx).map(|handle| handle.downgrade());

                view.update(cx, |view, _| view.focused = focused).ok();
                window.on_mouse_event(|event: &ScrollEvent, phase, _, _| {
                    if phase == DispatchPhase::Capture {
                        scroll::gesture(event);
                    } else {
                        scroll::passed();
                    }
                });
                // The pointer goes out of the window with no last move, and GPUI has it where it was.
                window.on_mouse_event(|event: &MouseExitEvent, phase, window, cx| {
                    if phase == DispatchPhase::Bubble && event.pressed_button.is_none() {
                        window.defer(cx, |window, cx| {
                            let gone = MouseMoveEvent {
                                position: point(px(-1.), px(-1.)),
                                ..MouseMoveEvent::default()
                            };

                            window.dispatch_event(PlatformInput::MouseMove(gone), cx);
                        });
                    }
                });
                // The system may bring back a drag of files, until it says that it is over.
                window.on_mouse_event(|event: &FileDropEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        let state = cx.global::<HostHandle>().0.state.borrow();
                        let away = matches!(event, FileDropEvent::Exited);

                        state
                            .dragging
                            .set(state.dragging.get().map(|(id, _)| (id, away)));
                    }
                });
                // A new press is nobody's yet.
                window.on_mouse_event(|_: &MouseDownEvent, phase, _, _| {
                    if phase == DispatchPhase::Capture {
                        PRESSED.set(None);
                        OVER.set(None);
                    }
                });
            },
        )
        .absolute()
        .size_0();

        root.when_some(background, |root, color| root.bg(color))
            .child(wheel)
            .children(children)
    }
}

use gpui::prelude::FluentBuilder;

/// What a `tooltip` or a `dragPreview` shows: the views under a node's child of that kind, which
/// `build` leaves out of the window's own tree. GPUI makes one of these when the pointer has
/// rested on the node or drags it, and draws it by the pointer.
struct Tip(Option<u32>);

impl Render for Tip {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let width = f32::from(window.viewport_size().width);
        let children: Vec<_> = self
            .0
            .and_then(|id| state.nodes.get(&id))
            .into_iter()
            .flat_map(|node| &node.children)
            .filter_map(|&child| build(&state, child, width, window, cx))
            .collect();

        rooted().children(children)
    }
}

/// What a `<View drag>` is dragged as. What it carries stays in JavaScript, which hears when
/// the drag starts: GPUI needs only to know that something of ours is in the air, and what it
/// says it is, for the views that take only some.
struct Dragged(Option<String>);

/// Whether a view with this `accept` takes a drag of this kind. Without one it takes every drag.
fn takes(accept: &Option<Vec<String>>, kind: &Option<String>) -> bool {
    match accept {
        Some(accept) => kind.as_ref().is_some_and(|kind| accept.contains(kind)),
        None => true,
    }
}

/// The paths of files, as JavaScript has them.
pub fn paths(paths: &ExternalPaths) -> Json {
    paths
        .paths()
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .into()
}

/// What GPUI knows a `<View group>` with no name as: it keeps the groups a view is inside by
/// name, and the nearest of a name is the one meant. It is no name a group can be given that
/// would make it another group.
const GROUP: &str = "";

thread_local! {
    /// The view the press under way belongs to: the innermost one under the pointer that takes
    /// presses. A view that drags the window does so only for a press of its own.
    static PRESSED: Cell<Option<u32>> = const { Cell::new(None) };
    /// The `<Anchored>` it is in, which has the pointer even where nothing in it takes presses.
    static OVER: Cell<Option<u32>> = const { Cell::new(None) };
}

/// Whether the last press belongs to something inside a node, and so is not one on the node.
pub fn pressed_inside(state: &State, id: u32) -> bool {
    [PRESSED.get(), OVER.get()].into_iter().flatten().any(|by| {
        // One that is gone was taken away by its own `onClick`, which is called first.
        by != id && (inside(state, by, id) || !state.nodes.contains_key(&by))
    })
}

/// One of the eight points on the edge of a box, as `anchor` and `attach` name them.
fn edge_point(name: &Json) -> Option<Anchor> {
    Some(match name.as_str()? {
        "top-left" => Anchor::TopLeft,
        "top" => Anchor::TopCenter,
        "top-right" => Anchor::TopRight,
        "left" => Anchor::LeftCenter,
        "right" => Anchor::RightCenter,
        "bottom-left" => Anchor::BottomLeft,
        "bottom" => Anchor::BottomCenter,
        "bottom-right" => Anchor::BottomRight,
        _ => return None,
    })
}

/// An `{ x, y }` in pixels. An axis left out is zero.
fn pixels(value: &Json) -> Point<Pixels> {
    let axis = |name: &str| px(value[name].as_f64().unwrap_or(0.) as f32);

    point(axis("x"), axis("y"))
}

/// A node's `deferred`: its priority among what GPUI paints after the rest of the window.
fn deferred_priority(state: &State, node: &Node) -> Option<usize> {
    let priority = node.props.get("deferred")?.as_u64()? as usize;

    over(state, node, raised(state, node).saturating_add(priority))
}

/// How far over the window what this node is in is painted. GPUI has one order for all of a window,
/// so what is `deferred` in a dialog is to come after the dialog, and not only after the window.
fn raised(state: &State, node: &Node) -> usize {
    let raised = state.raised.borrow();
    let mut around = node.parent.filter(|_| !raised.is_empty());

    while let Some(id) = around {
        if let Some(&by) = raised.get(&id) {
            return by;
        }

        around = state.nodes.get(&id).and_then(|node| node.parent);
    }

    0
}

/// The priority to paint something of a node's over the window with, or nothing in what is by the
/// pointer. GPUI draws a tooltip and what is dragged after all that is over the window, and panics
/// at something put off in one.
pub fn over(state: &State, node: &Node, priority: usize) -> Option<usize> {
    let mut around = Some(node);

    while let Some(node) = around {
        if matches!(node.kind.as_str(), "tooltip" | "preview") {
            return None;
        }

        around = node.parent.and_then(|id| state.nodes.get(&id));
    }

    Some(priority)
}

/// Paints an element after the rest of the window, and over what has a lower priority. Without
/// one it is painted where it is.
pub fn defer(element: impl IntoElement, priority: Option<usize>) -> AnyElement {
    match priority {
        Some(priority) => deferred(element).with_priority(priority).into_any_element(),
        None => element.into_any_element(),
    }
}

/// The element of a node, or nothing for one that does not show.
pub fn build(
    state: &State,
    id: u32,
    width: f32,
    window: &mut Window,
    cx: &mut App,
) -> Option<AnyElement> {
    let node = state.nodes.get(&id)?;

    // GPUI gives one with `display: 'none'` no room, and still has Tab stop at it.
    if node.hidden || node.gone(width) {
        return None;
    }

    let element = match node.kind.as_str() {
        // With an id it is text a screen reader reads, and that a button takes its name from.
        "raw" => gpui::Text::new((id as usize).into(), SharedString::from(node.text.clone()))
            .into_any_element(),
        "view" | "list" | "uniform-list" => {
            let children: Vec<_> = if node.kind == "view" {
                node.children
                    .iter()
                    .filter_map(|&child| build(state, child, width, window, cx))
                    .collect()
            } else {
                rows::draw(state, id, node, width, window)
                    .into_iter()
                    .collect()
            };
            let enabled = node.flag("focusable") && !node.flag("disabled");
            let (focus, reveal) = focus(state, node, id, enabled, window, cx);
            let grips: &[Grip] = if node.flag("dragWindow") {
                &state.grips
            } else {
                &[]
            };
            // A View lays its children out in a column, as in React Native. GPUI's div is a block.
            let view = div()
                .flex()
                .flex_col()
                .id(id as usize)
                .when_some(focus, |view, focus| view.track_focus(&focus))
                .when_some(
                    rows::items(node),
                    StatefulInteractiveElement::aria_size_of_set,
                )
                .children(grips.iter().map(|grip| grip()))
                .children(children);

            viewed(
                view,
                state,
                node,
                id,
                window,
                reveal,
                listened(state, node, id),
            )
        }
        "anchored" => {
            let children: Vec<_> = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width, window, cx))
                .collect();
            let priority =
                deferred_priority(state, node).or_else(|| over(state, node, raised(state, node)));
            let content = decorate(
                div().flex().flex_col().id(id as usize),
                state,
                node,
                id,
                window,
            )
            // It is painted over the rest of the window, so a press on it stops at it. In what is
            // dragged it is not to be in the way of the drop.
            .when(priority.is_some(), |content| {
                content.block_mouse_except_scroll()
            })
            .capture_any_mouse_down(move |_, _, _| OVER.set(Some(id)))
            .children(children);
            let prop = |name: &str| node.props.get(name);
            let mut placed = anchored().child(content);

            if let Some(anchor) = prop("anchor").and_then(edge_point) {
                placed = placed.anchor(anchor);
            }

            if let Some(offset) = prop("offset") {
                placed = placed.offset(pixels(offset));
            }

            placed = match prop("snap") {
                Some(Json::Bool(true)) => placed.snap_to_window(),
                Some(Json::Number(margin)) => placed.snap_to_window_with_margin(Edges::all(px(
                    margin.as_f64().unwrap_or(0.) as f32,
                ))),
                _ => placed,
            };

            let attach = prop("attach").and_then(edge_point);
            let position = prop("position").map(pixels);

            // GPUI wants the box to attach to before anything is laid out. So this sits over the
            // view it is in, taking no room, and lays the content out once it has been told
            // where that is. With no `attach` and no `position` it goes at that view's corner.
            // ponytail: this is the box inside the view's border, so the content is that far in
            // from a view that has one. Use `offset`, or grow this by the border if it matters.
            return Some(
                canvas(
                    move |bounds, window, cx| {
                        let placed = match (position, attach) {
                            (Some(position), _) => placed.position(position),
                            (None, Some(corner)) => placed.attach(bounds, corner),
                            (None, None) => placed,
                        };
                        // Painted after the rest of the window, so nothing clips or covers it.
                        let mut element = defer(placed, priority);

                        // As wide as its content, which wraps at the window's width and not at
                        // the width of the view it is in.
                        element.prepaint_as_root(
                            bounds.origin,
                            window.viewport_size().into(),
                            window,
                            cx,
                        );

                        element
                    },
                    |_, mut element, window, cx| element.paint(window, cx),
                )
                .absolute()
                .top_0()
                .left_0()
                .size_full()
                .into_any_element(),
            );
        }
        "paragraph" => {
            let said = Paragraph::of(state, node, width);
            let text = said.text.clone();

            // What it says is its value as text, and its name as anything else.
            let element = match a11y::role(node) {
                Some(Role::Label) => div().id(id as usize).aria_value(text.clone()),
                _ => div().id(id as usize).aria_label(text.clone()),
            };
            let paragraph = decorate(element, state, node, id, window);
            let styled = StyledText::new(text).with_highlights(said.highlights);

            // Something to click in it makes it GPUI's `InteractiveText`, for the hand over what
            // can be clicked.
            let drawn = if said.links.is_empty() {
                styled.into_any_element()
            } else {
                let layout = styled.layout().clone();
                let (ranges, ids): (Vec<_>, Vec<_>) = said.links.into_iter().unzip();
                let text = InteractiveText::new(id as usize, styled)
                    .on_click(ranges.clone(), |_, _, _| {});

                // The clicks are heard by a view around it, not by `InteractiveText`, which
                // loses one let go before it has drawn again, as a tap on a trackpad can be.
                // Being inside the paragraph, it hears of a click before the paragraph does.
                let pressed = (layout.clone(), ranges.clone());

                div()
                    .id(id as usize)
                    // A press on a link is its own, as on a view with an `onClick`.
                    .on_mouse_down(MouseButton::Left, move |event, _, _| {
                        let (layout, ranges) = &pressed;
                        let on = layout.index_for_position(event.position);

                        if PRESSED.get().is_none()
                            && on.is_ok_and(|at| ranges.iter().any(|range| range.contains(&at)))
                        {
                            PRESSED.set(Some(id));
                        }
                    })
                    .on_click(move |event, _, cx| {
                        let ClickEvent::Mouse(click) = event else {
                            return;
                        };
                        let (Ok(down), Ok(up)) = (
                            layout.index_for_position(click.down.position),
                            layout.index_for_position(click.up.position),
                        ) else {
                            return;
                        };

                        for (range, &link) in ranges.iter().zip(&ids) {
                            if range.contains(&down) && range.contains(&up) {
                                let mut payload =
                                    mouse(link, "click", event.position(), event.modifiers());

                                payload["clickCount"] = json!(event.click_count());
                                emit(cx, "event", payload);
                            }
                        }
                    })
                    .child(text)
                    .into_any_element()
            };

            animated(paragraph.child(drawn), node, id)
        }
        "image" => {
            let fit = match node.props.get("objectFit").and_then(Json::as_str) {
                Some("cover") => ObjectFit::Cover,
                Some("fill") => ObjectFit::Fill,
                Some("none") => ObjectFit::None,
                Some("scale-down") => ObjectFit::ScaleDown,
                _ => ObjectFit::Contain,
            };

            let image = match node.embedded() {
                Some(image) => {
                    // ponytail: one that cannot be read has no `onError`: GPUI does not say so
                    // apart from its not being there yet. Decode it in `images.rs` for that.
                    loaded(node, id, window, cx, |window, cx| {
                        let shown = image.clone().use_render_image(window, cx)?;

                        Some(Ok(shown.size(0)))
                    });
                    img(ImageSource::Image(image))
                }
                None => {
                    let source = state.image(node);

                    let key = (source, node.max_pixels());

                    loaded(node, id, window, cx, |window, cx| {
                        Some(images::load(&key, window, cx)?.map(|(_, size)| size))
                    });
                    img(move |window: &mut Window, cx: &mut App| {
                        let decoded = images::load(&key, window, cx)?;

                        Some(decoded.map(|(image, _)| image))
                    })
                }
            }
            .object_fit(fit);

            let image = Told {
                element: decorate(image.id(id as usize), state, node, id, window),
                said: a11y::role(node)
                    .filter(|_| window.is_a11y_active())
                    .map(|_| decorate(div().id(id as usize), state, node, id, window)),
            };

            animated(image, node, id)
        }
        // As GPUI's `svg`, a drawing in one colour: the text colour where it is. That is
        // the node's own or, as for text, that of what it is inside, a button's `:hover` too.
        "svg" => {
            let document = state.svg(id);
            // As big as its `style` says. Without one it is as big as its `width` and `height`
            // say, and without those as its `viewBox` is: what was drawn at 24 by 24 is that.
            let length = |name: &str, part: usize| {
                let own = node.props.get(name).and_then(|value| match value {
                    Json::String(text) => text.trim_end_matches("px").parse().ok(),
                    value => value.as_f64(),
                });
                let boxed = || {
                    node.props
                        .get("viewBox")?
                        .as_str()?
                        .split([' ', ','])
                        .filter(|part| !part.is_empty())
                        .nth(part)?
                        .parse()
                        .ok()
                };

                own.or_else(boxed).map(|length: f64| px(length as f32))
            };
            let mut element = div().id(id as usize);

            if let Some(width) = length("width", 2) {
                element = element.w(width);
            }
            if let Some(height) = length("height", 3) {
                element = element.h(height);
            }

            // The colour here is known once this is painted, and no sooner.
            let drawing = node.drawing.clone();
            let drawn = canvas(
                |_, _, _| (),
                move |bounds, (), window, cx| images::draw(&drawing, document, bounds, window, cx),
            )
            .size_full();

            decorate(element, state, node, id, window)
                .child(drawn)
                .into_any_element()
        }
        // A package's.
        _ => {
            let draw = node.draw?;

            // It asks again for those it still shows, some of them only as it is laid out.
            node.asked.borrow_mut().clear();

            // In a place of its own, for what GPUI keeps by where in the code it was asked to.
            let element = window.with_id(id as usize, |window| {
                draw(crate::Node::new(state, id), window, cx)
            });

            let focus = state.focuses.borrow().get(&id).map(|(it, _)| it.clone());
            let reveal = revealed(state, id, focus.as_ref(), window);

            // Left if the package has not asked for a handle, with nothing to do it to.
            forget(state, id);

            // `Node::view` sees to one that is painted over the window. This is not that.
            let laid = listened(state, node, id).filter(|_| !lifted(state, id));

            scroll::wrap(element, id, None, reveal, laid)
        }
    };
    // The ref of a text or an image has no `scrollIntoView`, and a screen reader comes to it too.
    let element = if matches!(node.kind.as_str(), "paragraph" | "image" | "svg")
        && revealed(state, id, None, window)
    {
        scroll::wrap(element, id, None, true, None)
    } else {
        element
    };

    // GPUI paints in tree order. What it also has is a way to paint an element after the rest
    // of the window, in order of a priority, which is what `deferred` sets.
    Some(defer(element, deferred_priority(state, node)))
}

/// GPUI's `img` takes a role and a label and gives neither to a screen reader. This says what a
/// `div` made for the same node does, if a screen reader is to find it at all.
struct Told<E> {
    element: E,
    said: Option<Stateful<Div>>,
}

impl<E: Styled> Styled for Told<E> {
    fn style(&mut self) -> &mut StyleRefinement {
        self.element.style()
    }
}

impl<E: Element<PrepaintState = Option<Hitbox>>> Element for Told<E> {
    type RequestLayoutState = E::RequestLayoutState;
    type PrepaintState = E::PrepaintState;

    fn id(&self) -> Option<ElementId> {
        self.element.id()
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        self.element.source_location()
    }

    fn request_layout(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        self.element.request_layout(id, inspector, window, cx)
    }

    fn prepaint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        self.element
            .prepaint(id, inspector, bounds, layout, window, cx)
    }

    fn paint(
        &mut self,
        id: Option<&GlobalElementId>,
        inspector: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.element
            .paint(id, inspector, bounds, layout, prepaint, window, cx);
    }

    fn a11y_role(&self) -> Option<Role> {
        self.said.as_ref()?.a11y_role()
    }

    fn write_a11y_info(&self, node: &mut accesskit::Node) {
        if let Some(said) = &self.said {
            said.write_a11y_info(node);
        }
    }

    fn a11y_synthetic_children(
        &mut self,
        prepaint: &mut Self::PrepaintState,
        builder: &mut A11ySubtreeBuilder,
    ) {
        if let Some(said) = &mut self.said {
            Element::a11y_synthetic_children(said, prepaint, builder);
        }
    }
}

/// Whether a package paints what is inside a node over the window: see `Node::raise`.
pub fn lifted(state: &State, id: u32) -> bool {
    state.raised.borrow().contains_key(&id)
}

/// The size JavaScript was last told a node has, if it listens for that.
pub fn listened(state: &State, node: &Node, id: u32) -> Option<scroll::Laid> {
    node.hears("layout")
        .then(|| state.laid.borrow_mut().entry(id).or_default().clone())
}

/// An element with all that a `<View>` has: what `decorate` gives it, and it is dragged, scrolls
/// and moves.
pub fn viewed<E: Styled + StatefulInteractiveElement + IntoElement + 'static>(
    element: E,
    state: &State,
    node: &Node,
    id: u32,
    window: &Window,
    reveal: bool,
    laid: Option<scroll::Laid>,
) -> AnyElement {
    let mut view = decorate(element, state, node, id, window);

    if node.flag("drag") || node.props.contains_key("dragFiles") {
        view = draggable(view, state, node, id);
    }

    // GPUI scrolls a view along the axes its `overflow` says. What it does not do is tell anyone,
    // so a view that scrolls is given a handle to follow.
    let overflow = view.style().overflow.clone();
    let axes = point(
        overflow.x == Some(Overflow::Scroll),
        overflow.y == Some(Overflow::Scroll),
    );

    // Of a list it is the rows that scroll: see `rows.rs`.
    let list = matches!(node.kind.as_str(), "list" | "uniform-list");
    // GPUI has a view that scrolls one way take the wheel's other way for its own, and the gesture
    // would then be this view's and not that of what is around it. What GPUI has against that holds
    // a slow swipe to the way of its first pixel, so `scroll.rs` sees to it.
    let free = axes.x != axes.y && view.style().restrict_scroll_to_axis.take() == Some(false);
    let scroll = (!list && (axes.x || axes.y)).then(|| {
        let scroll = state.scroll(id);

        scroll.axes.set(axes);

        scroll::Scroller {
            scroll,
            axes,
            free,
            listens: node.hears("scroll"),
            rows: None,
        }
    });

    if let Some(scroller) = &scroll {
        view = view.track_scroll(&scroller.scroll.handle);
    }

    scroll::wrap(animated(view, node, id), id, scroll, reveal, laid)
}

/// Gives an element that hears nothing a node's styles, with those for the states that are
/// known as it is built.
pub fn styled<E: Styled>(
    mut element: E,
    state: &State,
    node: &Node,
    id: u32,
    window: &Window,
) -> E {
    let disabled = node.flag("disabled");
    let mut rules: Vec<_> = node
        .rules(f32::from(window.viewport_size().width))
        .filter(|rule| match rule.pseudo {
            None => true,
            Some(Pseudo::Disabled) => disabled,
            Some(pseudo) => !disabled && keyboard(state, node, id, pseudo, window) == Some(true),
        })
        .collect();

    rules.sort_by_key(|rule| rule.pseudo);

    for rule in rules {
        element.style().refine(&rule.style);
    }

    element
}

/// Whether the keyboard is where a style is for, if that is the host's to say. GPUI says it for
/// an element that tracks what it has the keyboard by. A package's may do so on something
/// inside, if it has said what by, and nothing of GPUI's is for what has the keyboard inside it.
fn keyboard(state: &State, node: &Node, id: u32, pseudo: Pseudo, window: &Window) -> Option<bool> {
    let has = || {
        state
            .focuses
            .borrow()
            .get(&id)
            .filter(|_| node.draw.is_some())
            .map(|(handle, _)| handle.is_focused(window))
    };

    match pseudo {
        Pseudo::FocusWithin => Some(within(state, id, window)),
        Pseudo::Focus => has(),
        Pseudo::FocusVisible => has().map(|has| has && window.last_input_was_keyboard()),
        _ => None,
    }
}

/// Applies a node's styles and events to its element.
pub fn decorate<E: Styled + StatefulInteractiveElement + 'static>(
    mut element: E,
    state: &State,
    node: &Node,
    id: u32,
    window: &Window,
) -> E {
    let width = f32::from(window.viewport_size().width);
    // In the order of `Pseudo`, which the styles of a drag go on in.
    let mut conditional: BTreeMap<Pseudo, Rc<StyleRefinement>> = BTreeMap::new();
    // The group each of `GroupHover`, `GroupActive` and `GroupDragOver` is about. `style.ts` lets a style name
    // one for each.
    let mut groups: HashMap<Pseudo, &str> = HashMap::new();

    // GPUI gives a press, and the pointer being there, to everything under the pointer. What
    // is painted over the rest of the window is in front of it, as it is in a browser, so it
    // takes those. The wheel still goes through, to what scrolls under it.
    if deferred_priority(state, node).is_some() {
        element = element.block_mouse_except_scroll();
    }

    // `style.ts` puts them in the order they override each other in.
    for rule in node.rules(width) {
        match rule.pseudo {
            Some(pseudo) => {
                groups.insert(pseudo, rule.group.as_deref().unwrap_or(GROUP));

                match conditional.entry(pseudo) {
                    Entry::Vacant(entry) => drop(entry.insert(rule.style.clone())),
                    Entry::Occupied(mut entry) => {
                        Rc::make_mut(entry.get_mut()).refine(&rule.style);
                    }
                }
            }
            None => element.style().refine(&rule.style),
        }
    }

    // A disabled element is still one a screen reader finds.
    // Where a paragraph is drawn by `InteractiveText`, that says the text itself, and the
    // paragraph is in the tree only if it has more to say.
    let said_within = node.kind == "paragraph"
        && a11y::role(node) == Some(Role::Label)
        && !node.props.keys().any(|name| name.starts_with("aria-"))
        && text::linked(state, node);

    let unseen = node.unseen(width);

    if !said_within || unseen {
        element = a11y::describe(element, node, unseen);
    }

    let read = window.is_a11y_active();

    // An `<Anchored>` is over the window, and in no view that scrolls.
    if read && node.kind != "anchored" {
        element = element.on_a11y_action(AccessibleAction::ScrollIntoView, move |_, _, cx| {
            ask(cx, id, Ask::Show);
        });
    }

    // Before a disabled element is done with: its tooltip is often why it is disabled.
    let tip = node.children.iter().copied().find(|child| {
        state
            .nodes
            .get(child)
            .is_some_and(|child| child.kind == "tooltip")
    });

    if let Some(tip) = tip {
        let build = move |_: &mut Window, cx: &mut App| AnyView::from(cx.new(|_| Tip(Some(tip))));
        let variant = node.props.get("tooltipVariant").and_then(Json::as_str);

        // One the pointer can go into stays while the pointer is in it.
        element = if variant == Some("interactive") {
            element.hoverable_tooltip(build)
        } else {
            element.tooltip(build)
        };

        if let Some(delay) = node.props.get("tooltipDelay").and_then(Json::as_f64) {
            element = element.tooltip_show_delay(Duration::from_millis(delay.max(0.) as u64));
        }
    }

    // A disabled element wears its `:disabled` styles over its own and nothing else: it takes no
    // focus, has no other states and hears no events.
    let disabled = conditional.remove(&Pseudo::Disabled);

    if node.flag("disabled") {
        if let Some(disabled) = disabled {
            element.style().refine(&disabled);
        }

        return element;
    }

    // GPUI's own way gives it the keyboard where it is, which may be out of sight.
    if read && taken_by(state, id).is_some() {
        element = element.on_a11y_action(AccessibleAction::Focus, move |_, _, cx| {
            ask(cx, id, Ask::Focus);
        });
    }

    if read && node.draw.is_none() && node.hears("click") {
        // On Windows a screen reader has this in place of a press for what opens and closes.
        let turn = a11y::flag(node, "aria-expanded").map(|open| {
            if open {
                AccessibleAction::Collapse
            } else {
                AccessibleAction::Expand
            }
        });

        for action in [Some(AccessibleAction::Click), turn].into_iter().flatten() {
            element = element.on_a11y_action(action, move |_, window, cx| {
                press(id, window, cx);
            });
        }
    }

    // What dropped on it the view takes: of ours with an `onDrop`, every kind or the kinds its
    // `accept` names, and files with an `onDropFiles`.
    let accept: Rc<Option<Vec<String>>> = Rc::new(match node.props.get("accept") {
        Some(Json::String(kind)) => Some(vec![kind.clone()]),
        Some(Json::Array(kinds)) => Some(
            kinds
                .iter()
                .filter_map(|kind| kind.as_str().map(str::to_owned))
                .collect(),
        ),
        _ => None,
    });
    let drops = node.hears("drop");
    let files = node.hears("dropFiles");

    for (pseudo, refinement) in conditional {
        // GPUI puts these on under its other states, so they are as good as the view's own.
        if let Some(known) = keyboard(state, node, id, pseudo, window) {
            if known {
                element.style().refine(&refinement);
            }

            continue;
        }

        let refine = move |mut style: StyleRefinement| {
            style.refine(&refinement);
            style
        };

        element = match pseudo {
            Pseudo::Hover => element.hover(refine),
            Pseudo::Active => element.active(refine),
            Pseudo::Focus => element.focus(refine),
            Pseudo::FocusVisible => element.focus_visible(refine),
            Pseudo::GroupHover => element.group_hover(groups[&pseudo].to_owned(), refine),
            Pseudo::GroupActive => element.group_active(groups[&pseudo].to_owned(), refine),
            // While anything is dragged over its group. GPUI styles nothing on an element
            // without a hitbox, and gives it one for a drag style of its own but not for a
            // group's: so it is given one of its own, that changes nothing.
            Pseudo::GroupDragOver => {
                let group = groups[&pseudo].to_owned();
                let refine = Rc::new(refine);
                let ours = refine.clone();

                element
                    .group_drag_over::<Dragged>(group.clone(), move |style| ours(style))
                    .group_drag_over::<ExternalPaths>(group, move |style| refine(style))
                    .drag_over::<Dragged>(|style, _, _, _| style)
            }
            // While anything is dragged over it: one of ours, or files from outside.
            Pseudo::DragOver => {
                let refine = Rc::new(refine);
                let ours = refine.clone();

                element
                    .drag_over::<Dragged>(move |style, _, _, _| ours(style))
                    .drag_over::<ExternalPaths>(move |style, _, _, _| refine(style))
            }
            // While something is dragged over a view that takes drops: what it would take, for
            // the one, and what it would not, for the other. GPUI asks for the style of each
            // thing in the air, so one answer does for both.
            Pseudo::DragAccept | Pseudo::DragReject if drops || files => {
                let wanted = pseudo == Pseudo::DragAccept;
                let refine = Rc::new(refine);
                let (accept, ours) = (accept.clone(), refine.clone());

                element
                    .drag_over::<Dragged>(move |style, Dragged(kind), _, _| {
                        if (drops && takes(&accept, kind)) == wanted {
                            ours(style)
                        } else {
                            style
                        }
                    })
                    .drag_over::<ExternalPaths>(move |style, _, _, _| {
                        if files == wanted {
                            refine(style)
                        } else {
                            style
                        }
                    })
            }
            // Taken out or put on above, or on a view nothing can be dropped on.
            Pseudo::Disabled | Pseudo::FocusWithin | Pseudo::DragAccept | Pseudo::DragReject => {
                element
            }
        };
    }

    match node.props.get("group") {
        Some(Json::Bool(true)) => element = element.group(GROUP),
        Some(Json::String(name)) => element = element.group(name.clone()),
        _ => {}
    }

    let has = |event: &str| node.hears(event);

    // GPUI tells of every move of the pointer while something is dragged, wherever in the
    // window that is, and with it where this view is.
    if has("dragMove") {
        let accept = accept.clone();

        element = element.on_drag_move(move |event: &DragMoveEvent<Dragged>, _, cx| {
            if !takes(&accept, &event.drag(cx).0) {
                return;
            }

            let position = event.event.position;
            let mut payload = mouse(id, "dragMove", position, event.event.modifiers);

            payload["bounds"] = json!({
                "x": f32::from(event.bounds.origin.x),
                "y": f32::from(event.bounds.origin.y),
                "width": f32::from(event.bounds.size.width),
                "height": f32::from(event.bounds.size.height),
            });
            emit(cx, "event", payload);
        });
    }

    // GPUI gives a drop to the innermost view that listens for one. So a view that would not
    // take what is in the air does not listen, and the drop goes on to the views around it.
    if drops && takes(&accept, &state.dragged.borrow()) {
        element = element.on_drop(move |Dragged(kind): &Dragged, window, cx| {
            // This frame may be older than the drag.
            if takes(&accept, kind) {
                let event = mouse(id, "drop", window.mouse_position(), window.modifiers());

                emit(cx, "event", event);
            }
        });
    }

    if has("dropFiles") {
        element = element.on_drop(move |dropped: &ExternalPaths, window, cx| {
            let mut event = mouse(id, "dropFiles", window.mouse_position(), window.modifiers());

            event["paths"] = paths(dropped);
            emit(cx, "event", event);
        });
    }

    let drags = node.flag("dragWindow");

    // A press on something that takes presses is its own. It is heard here before it is by the
    // views around it, so one of those that drags the window knows to leave it alone.
    if has("click") || has("mouseDown") {
        element = element.on_mouse_down(MouseButton::Left, move |_, _, _| {
            if PRESSED.get().is_none() {
                PRESSED.set(Some(id));
            }
        });
    }

    if drags {
        element = element
            // ponytail: Windows moves a window from an area it is told of, which is this, and
            // nobody has tried it there. If a button inside one cannot be pressed on Windows,
            // GPUI is giving its press to this area: tell it the button is in front.
            .window_control_area(WindowControlArea::Drag)
            .on_mouse_down(
                MouseButton::Left,
                move |event: &MouseDownEvent, window, _| {
                    // GPUI is told not to go on with a press by what has taken it, which is what
                    // takes the keyboard by it, and what a package says so of.
                    if PRESSED.get().is_some_and(|by| by != id) || window.default_prevented() {
                        return;
                    }

                    // One that drags the window around this one leaves the press alone too.
                    PRESSED.set(Some(id));

                    // What the system's own title bar does: it zooms or minimizes, as it is set to.
                    if event.click_count == 2 {
                        window.titlebar_double_click();
                    } else {
                        window.start_window_move();
                    }
                },
            );
    }

    if has("click") {
        element = element.on_click(move |event: &ClickEvent, _, cx| {
            emit(cx, "event", clicked(id, event));
        });
    }

    if has("mouseDown") {
        element = element.on_mouse_down(MouseButton::Left, move |event: &MouseDownEvent, _, cx| {
            emit(
                cx,
                "event",
                mouse(id, "mouseDown", event.position, event.modifiers),
            );
        });
    }

    // A press of the right button, or of what the system counts as one: a click with Control
    // held, on macOS. It goes to the innermost view under the pointer that asks for it and to
    // none around that one, which would each open a menu of their own.
    if has("contextMenu") {
        element =
            element.on_mouse_down(MouseButton::Right, move |event: &MouseDownEvent, _, cx| {
                if PRESSED.get().is_some() {
                    return;
                }

                PRESSED.set(Some(id));
                emit(
                    cx,
                    "event",
                    mouse(id, "contextMenu", event.position, event.modifiers),
                );
            });
    }

    // A press anywhere in the window but here, with any button and on anything.
    if has("mouseDownOut") {
        element = element.on_mouse_down_out(move |event: &MouseDownEvent, _, cx| {
            emit(
                cx,
                "event",
                mouse(id, "mouseDownOut", event.position, event.modifiers),
            );
        });
    }

    if has("mouseUp") {
        element = element.on_mouse_up(MouseButton::Left, move |event: &MouseUpEvent, _, cx| {
            emit(
                cx,
                "event",
                mouse(id, "mouseUp", event.position, event.modifiers),
            );
        });
    }

    if has("mouseMove") {
        element = element.on_mouse_move(move |event: &MouseMoveEvent, _, cx| {
            emit(
                cx,
                "event",
                mouse(id, "mouseMove", event.position, event.modifiers),
            );
        });
    }

    // A key travels from what has the keyboard up to the window, so a view hears the keys pressed
    // while the keyboard is in it or inside it, and no others.
    if has("keyDown") {
        element = element.on_key_down(move |event: &KeyDownEvent, _, cx| {
            let mut payload = key(id, "keyDown", &event.keystroke);

            payload["repeat"] = json!(event.is_held);
            emit(cx, "event", payload);
        });
    }

    if has("keyUp") {
        element = element.on_key_up(move |event: &KeyUpEvent, _, cx| {
            emit(cx, "event", key(id, "keyUp", &event.keystroke));
        });
    }

    if has("mouseEnter") || has("mouseLeave") {
        element = element.on_hover(move |hovered, _, cx: &mut App| {
            emit(
                cx,
                "event",
                json!({ "id": id, "type": if *hovered { "mouseEnter" } else { "mouseLeave" } }),
            );
        });
    }

    element
}

/// Whether this or something inside it has the keyboard.
/// ponytail: it looks through all that has had the keyboard, for each view that asks. Look once
/// a frame if a window is ever full of `:focus-within`.
fn within(state: &State, id: u32, window: &Window) -> bool {
    state
        .focuses
        .borrow()
        .iter()
        .find(|(_, (handle, _))| handle.is_focused(window))
        .is_some_and(|(&focused, _)| inside(state, focused, id))
}

/// Whether a node is this one or inside it.
fn inside(state: &State, node: u32, id: u32) -> bool {
    let mut at = Some(node);

    while let Some(node) = at {
        if node == id {
            return true;
        }

        at = state.nodes.get(&node).and_then(|node| node.parent);
    }

    false
}

/// Sets what an `animation` or a `spring` has for `phase`.
fn tween<E: Styled>(mut element: E, motion: &Motion, phase: f32) -> E {
    element.style().refine(&motion.at(phase));

    element
}

/// GPUI's `Animation` for an `animation`: how long, how often and by which of GPUI's easings.
fn timed(motion: &Json) -> Animation {
    // No time at all would divide by none.
    let duration = motion["duration"]
        .as_f64()
        .unwrap_or(0.)
        .clamp(1., f64::from(u32::MAX));
    let mut animation = Animation::new(Duration::from_secs_f64(duration / 1000.));

    animation = match &motion["repeat"] {
        Json::Bool(true) => animation.repeat(),
        Json::String(how) if how == "synced" => animation.repeat_synced(),
        _ => animation,
    };

    if let Some(steps) = motion["steps"].as_u64() {
        animation = animation.with_steps(steps as usize);
    }
    if let Some(fps) = motion["maxFps"].as_f64() {
        animation = animation.with_max_fps(fps as f32);
    }

    let easing: Box<dyn Fn(f32) -> f32> = match motion["easing"].as_str() {
        Some("quadratic") => Box::new(quadratic),
        Some("ease-in-out") => Box::new(ease_in_out),
        Some("ease-out-quint") => Box::new(ease_out_quint()),
        Some("heartbeat") => Box::new(heartbeat),
        Some("pulsating") => Box::new(pulsating_between(0., 1.)),
        _ => Box::new(linear),
    };

    // There and back in the one run.
    if motion["bounce"] == true {
        animation.with_easing(bounce(easing))
    } else {
        animation.with_easing(easing)
    }
}

/// GPUI's `with_spring` for a `spring`. GPUI keeps where the spring is and how fast it moves
/// by the element's id, so a new `phase` is gone to from there.
fn sprung<E: Styled + IntoElement + 'static>(
    element: E,
    id: u32,
    spring: Rc<Motion>,
) -> SpringAnimationElement<E> {
    let number = |name: &str, least: f32, unsaid: f32| {
        spring.how[name]
            .as_f64()
            .map_or(unsaid, |number| (number as f32).max(least))
    };
    // GPUI's arithmetic needs some stiffness and some mass.
    let config = SpringConfig::new(
        number("stiffness", 0.001, 170.),
        number("damping", 0., 26.),
        number("mass", 0.001, 1.),
    );
    let phase = number("phase", f32::MIN, 0.);

    element.with_spring(
        ("spring", id),
        SpringAnimation::new(config).to(phase),
        move |element, phase: f32| tween(element, &spring, phase),
    )
}

/// The element with its `animation` and its `spring`, if it has them: GPUI's `with_animations`
/// and `with_spring`, which restyle it for each frame until they are done. An `animation` is
/// one or a list, each run when the one before is done. Where an `animation` and a `spring`
/// set the same property the spring has it.
fn animated<E: Styled + IntoElement + 'static>(element: E, node: &Node, id: u32) -> AnyElement {
    let steps = node.animation.clone();
    let chain: Vec<_> = steps.iter().map(|step| timed(&step.how)).collect();

    match (node.spring.clone(), chain.is_empty()) {
        (None, true) => element.into_any_element(),
        (Some(spring), true) => sprung(element, id, spring).into_any_element(),
        (None, false) => element
            .with_animations(("animation", id), chain, move |element, step, phase| {
                tween(element, &steps[step], phase)
            })
            .into_any_element(),
        (Some(spring), false) => sprung(element, id, spring)
            .with_animations(("animation", id), chain, move |element, step, phase| {
                element.map_element(|element| tween(element, &steps[step], phase))
            })
            .into_any_element(),
    }
}

/// Makes a `<View drag>` something to drag, which shows its `dragPreview` by the pointer.
fn draggable<E: StatefulInteractiveElement>(element: E, state: &State, node: &Node, id: u32) -> E {
    let dragged = Dragged(
        node.props
            .get("dragType")
            .and_then(Json::as_str)
            .map(str::to_owned),
    );
    let preview = node.children.iter().copied().find(|child| {
        state
            .nodes
            .get(child)
            .is_some_and(|child| child.kind == "preview")
    });
    // GPUI draws what this gives by the pointer, and has nothing of its own to draw.
    let element = element.on_drag(dragged, move |dragged, _, _, cx| {
        let host = cx.global::<HostHandle>().0.clone();

        // JavaScript keeps what is dragged from here on, whatever becomes of this view.
        host.state.borrow().dragged.replace(dragged.0.clone());
        host.state.borrow().dragging.set(Some((id, false)));
        emit(cx, "event", json!({ "id": id, "type": "dragStart" }));
        cx.new(|_| Tip(preview))
    });
    // Found as an `<Image>`'s file is: beside the bundle, unless the path is whole.
    let files: Vec<_> = node
        .props
        .get("dragFiles")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .map(|path| state.root.join(path))
        .collect();

    if files.is_empty() {
        return element;
    }

    // Once the pointer is out of the window the system has the drag, and it is of these.
    element.external_drag_payload(move |_: &Dragged, _, cx| {
        let host = cx.global::<HostHandle>().0.clone();

        host.state.borrow().dragging.set(Some((id, true)));
        Some(ExternalDragPayload::Files(FileDragPaths::new(
            files.iter().map(|path| (path.clone(), path.is_dir())),
        )))
    })
}

/// Tells JavaScript how loading an image went, once for each thing the image shows. `load` gives
/// the size the file has, whatever size it is decoded at.
fn loaded(
    node: &Node,
    id: u32,
    window: &mut Window,
    cx: &mut App,
    load: impl FnOnce(&mut Window, &mut App) -> Option<Result<Size<DevicePixels>, ImageCacheError>>,
) {
    let listens = node.hears("load") || node.hears("error");

    if !listens || node.loaded.get() {
        return;
    }

    // Nothing yet while it loads. The image asks for another frame when that is over.
    let Some(result) = load(window, cx) else {
        return;
    };
    let src = node.props.get("src").and_then(Json::as_str).unwrap_or("");
    // GPUI draws an SVG at twice its own size. One is told by its name, as in `max_pixels`.
    let svg = src.ends_with(".svg") || src.starts_with("data:image/svg");
    let scale = if svg { 2 } else { 1 };
    let (kind, mut event) = match result {
        Ok(size) => (
            "load",
            json!({ "width": size.width.0 / scale, "height": size.height.0 / scale }),
        ),
        Err(error) => ("error", json!({ "message": error.to_string() })),
    };

    node.loaded.set(true);

    if node.hears(kind) {
        event["id"] = id.into();
        event["type"] = kind.into();
        // After the frame: JavaScript may answer with a commit, and the tree is borrowed.
        cx.defer(move |cx| emit(cx, "event", event));
    }
}

/// The focus handle of a node, if it can take the keyboard, which is what `enabled` says. It is
/// kept from frame to frame, so that JavaScript can send the keyboard to it, and `tell` can say
/// when it comes and goes. With it, whether the node is to come into view, which any can be
/// asked to.
fn focus(
    state: &State,
    node: &Node,
    id: u32,
    enabled: bool,
    window: &mut Window,
    cx: &mut App,
) -> (Option<FocusHandle>, bool) {
    let mut focuses = state.focuses.borrow_mut();

    // Asking it for the keyboard changes nothing. One that has it no longer tracks it, by which
    // GPUI has the window take it.
    if !enabled {
        forget(state, id);

        return (None, revealed(state, id, None, window));
    }

    let (handle, _) = focuses
        .entry(id)
        .or_insert_with(|| (cx.focus_handle(), false));
    let handle = ordered(handle.clone(), node);

    obey(state, id, &handle, enabled, window, cx);

    let reveal = revealed(state, id, Some(&handle), window);

    (Some(handle), reveal)
}

/// Tells JavaScript what in this window the keyboard has gone from and come to, once a frame is
/// built: what is no longer in it has lost it too.
fn tell(window_node: u32, window: &Window, cx: &mut App) {
    let state = cx.global::<HostHandle>().0.state.clone();
    let state = state.borrow();
    // What is in a window behind another does not have the keyboard.
    let active = window.is_window_active();
    let mut changes = Vec::new();

    for (&id, (handle, had)) in state.focuses.borrow_mut().iter_mut() {
        // A component that is disabled may still have it, and is not said to.
        let has = active
            && handle.is_focused(window)
            && state
                .nodes
                .get(&id)
                .is_some_and(|node| !node.flag("disabled"));

        if has != *had && inside(&state, id, window_node) {
            *had = has;
            changes.push((has, id));
        }
    }

    // It is gone from the one before it is told to have come to the other.
    changes.sort_unstable();

    for (has, id) in changes {
        let kind = if has { "focus" } else { "blur" };

        if state.nodes.get(&id).is_some_and(|node| node.hears(kind)) {
            let event = json!({ "id": id, "type": kind });

            // After the frame: JavaScript may answer with a commit, and the tree is borrowed.
            cx.defer(move |cx| emit(cx, "event", event));
        }
    }
}

/// A focus handle given a node's `tabIndex`, which is HTML's: below zero and Tab passes it
/// over, as it does one that is disabled, zero or none and it comes where it is in the tree,
/// above zero and it comes before all of those, lowest first.
pub fn ordered(handle: FocusHandle, node: &Node) -> FocusHandle {
    let index = node
        .props
        .get("tabIndex")
        .and_then(Json::as_i64)
        .unwrap_or(0) as isize;

    handle
        .tab_stop(index >= 0 && !node.flag("disabled"))
        .tab_index(if index > 0 { isize::MIN + index } else { 0 })
}

/// Gives this node the keyboard or takes it, if JavaScript asked that with its ref. One that is
/// disabled is not given it, and is left it if it has it, for Tab to go on from there.
///
/// That is done once the frame is: what was built before this node was told where the keyboard
/// is, and GPUI takes two that say they have it in one frame for a mistake.
pub fn obey(
    state: &State,
    id: u32,
    handle: &FocusHandle,
    enabled: bool,
    window: &mut Window,
    cx: &mut App,
) {
    let focus = asked(state, id, Ask::Focus) && enabled;
    let blur = asked(state, id, Ask::Blur);
    let handle = handle.clone();

    if focus {
        window.defer(cx, move |window, cx| {
            window.focus(&handle, cx);
            // It is to be seen, had it the keyboard already or not.
            scroll::follow(window);
            window.refresh();
        });
    } else if blur && handle.is_focused(window) {
        window.defer(cx, move |window, cx| {
            // Another may have been given it since.
            if handle.is_focused(window) {
                window.blur(cx);
            }
        });
    }
}

/// What a node takes the keyboard by, if it does. A `<View>` that no longer does still has it.
fn taken_by(state: &State, id: u32) -> Option<FocusHandle> {
    let node = state.nodes.get(&id)?;

    if node.draw.is_none() && !node.flag("focusable") {
        return None;
    }

    state.focuses.borrow().get(&id).map(|(it, _)| it.clone())
}

/// Presses a node for a screen reader, as Return does. GPUI's own way is a press of the mouse at the
/// middle of it, which is on whatever is there: a link in its label, or something else altogether
/// if the node is out of sight.
pub fn press(id: u32, window: &mut Window, cx: &mut App) {
    let state = cx.global::<HostHandle>().0.state.clone();
    let focus = taken_by(&state.borrow(), id);

    if let Some(focus) = focus {
        let keystroke = Keystroke::parse("enter").expect("enter is a key");

        window.focus(&focus, cx);
        window.dispatch_keystroke(keystroke.clone(), cx);
        window.dispatch_event(PlatformInput::KeyUp(KeyUpEvent { keystroke }), cx);
    } else {
        let click = ClickEvent::Keyboard(KeyboardClickEvent::default());

        emit(cx, "event", clicked(id, &click));
    }
}

/// Whether a node is to come into view: it was asked to, or it has just been given the keyboard.
/// It is asked until it has been laid out in its place: a list also builds rows to measure them.
fn revealed(state: &State, id: u32, handle: Option<&FocusHandle>, window: &Window) -> bool {
    state.wanted.borrow().contains(&(id, Ask::Show))
        || scroll::following(window) && handle.is_some_and(|handle| handle.is_focused(window))
}

/// Forgets what was asked of a node that cannot take the keyboard about the keyboard.
fn forget(state: &State, id: u32) {
    state
        .wanted
        .borrow_mut()
        .retain(|&(wanted, ask)| wanted != id || ask == Ask::Show);
}

/// Whether JavaScript has asked this of this node with its ref. It is told once.
pub fn asked(state: &State, id: u32, ask: Ask) -> bool {
    let mut wanted = state.wanted.borrow_mut();
    let before = wanted.len();

    wanted.retain(|&request| request != (id, ask));

    wanted.len() != before
}

fn mouse(id: u32, kind: &str, position: Point<Pixels>, modifiers: Modifiers) -> Json {
    json!({
        "id": id,
        "type": kind,
        "x": f32::from(position.x),
        "y": f32::from(position.y),
        "modifiers": held(modifiers),
    })
}

fn clicked(id: u32, event: &ClickEvent) -> Json {
    let mut payload = mouse(id, "click", event.position(), event.modifiers());

    payload["clickCount"] = json!(event.click_count());
    payload
}

fn key(id: u32, kind: &str, keystroke: &Keystroke) -> Json {
    json!({
        "id": id,
        "type": kind,
        "key": keystroke.key,
        "modifiers": held(keystroke.modifiers),
    })
}

fn held(modifiers: Modifiers) -> Json {
    json!({
        "shift": modifiers.shift,
        "control": modifiers.control,
        "alt": modifiers.alt,
        // Command on macOS, Control elsewhere: the key shortcuts are made with on each.
        "meta": if cfg!(target_os = "macos") { modifiers.platform } else { modifiers.control },
    })
}
