//! Builds GPUI elements from the node tree. This runs every frame a window is dirty, and never
//! calls into JavaScript: styles, breakpoints and hover states are all resolved here.

use std::{
    cell::Cell,
    collections::{BTreeMap, HashMap, btree_map::Entry},
    rc::Rc,
    time::{Duration, Instant},
};

use gpui::{
    Anchor, Animation, AnimationExt, AnyView, AppContext, CursorStyle, DispatchPhase,
    DragMoveEvent, Edges, Entity, ExternalDragPayload, ExternalPaths, FileDragPaths, FocusHandle,
    ImageSource, KeyDownEvent, KeyUpEvent, Keystroke, ObjectFit, ScrollEvent, SpringAnimation,
    SpringAnimationElement, SpringConfig, StyledImage, WindowControlArea, anchored, bounce,
    ease_in_out, ease_out_quint, heartbeat, linear, pulsating_between, px, quadratic,
};
use gpui::{
    AnyElement, App, ClickEvent, Context, Div, InteractiveElement, InteractiveText, IntoElement,
    Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Overflow, ParentElement,
    Pixels, Point, Refineable, Render, Role, SharedString, Size, StatefulInteractiveElement,
    StyleRefinement, Styled, StyledText, WeakFocusHandle, Window, WindowAppearance, canvas,
    deferred, div, img, point,
};
use serde_json::{Value as Json, json};

use crate::{
    a11y,
    host::{HostHandle, emit},
    images, menu, scroll, stats,
    style::{self, Motion},
    text::{self, Paragraph},
    textbox::{TextBox, TextBoxElement},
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
            // Tab moves the keyboard on to the next field or focusable view, and Shift-Tab back.
            // A text box does this itself, before the key gets here.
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

        let started = Instant::now();
        let children: Vec<_> = node
            .children
            .iter()
            .filter_map(|&child| build(&state, child, width, window, cx))
            .collect();
        // What the main thread has been doing, in the corner of a `<Window stats>`.
        let stats = node.flag("stats").then(|| {
            div()
                .absolute()
                .top_2()
                .right_2()
                .px_2()
                .py_1()
                .rounded_md()
                .bg(gpui::black().opacity(0.8))
                .text_color(gpui::white())
                .text_xs()
                .children(
                    stats::frame(started.elapsed())
                        .lines()
                        .map(|line| div().child(line.to_owned())),
                )
        });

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
                    }
                });
                // A new press is nobody's yet. It ends the `:context-menu` of a view that has
                // opened no menu, which nothing else would.
                window.on_mouse_event(|_: &MouseDownEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture {
                        PRESSED.set(None);

                        let state = cx.global::<HostHandle>().0.state.clone();
                        let state = state.borrow();

                        if let Some((_, None)) = state.menu.get() {
                            state.menu.set(None);
                            window.refresh();
                        }
                    }
                });
            },
        )
        .absolute()
        .size_0();

        root.when_some(background, |root, color| root.bg(color))
            .child(wheel)
            .children(children)
            .children(stats)
    }
}

use gpui::prelude::FluentBuilder;

/// What a tooltip shows: the views under a node's `tooltip` child, which `build` leaves out of
/// the window's own tree. GPUI makes one of these when the pointer has rested on the node, and
/// draws it by the pointer.
struct Tip(u32);

impl Render for Tip {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let width = f32::from(window.viewport_size().width);
        let children: Vec<_> = state
            .nodes
            .get(&self.0)
            .into_iter()
            .flat_map(|node| &node.children)
            .filter_map(|&child| build(&state, child, width, window, cx))
            .collect();

        rooted().children(children)
    }
}

/// What a `<View drag>` without a `dragPreview` shows by the pointer: the view drawn again, as
/// big as it was and as it looks at rest. GPUI draws it apart from the window's tree, so it is
/// given the text styles the view has from the views around it.
struct Ghost(u32, Option<Size<Pixels>>);

impl Render for Ghost {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let width = f32::from(window.viewport_size().width);
        let mut around = Vec::new();
        let mut next = state.nodes.get(&self.0).and_then(|node| node.parent);

        while let Some(node) = next.and_then(|id| state.nodes.get(&id)) {
            around.push(node);
            next = node.parent;
        }

        // Outermost first, so that a nearer view's overrides a farther one's.
        let mut inherited = StyleRefinement::default();

        for rule in around
            .iter()
            .rev()
            .flat_map(|node| node.rules(width))
            .filter(|rule| rule.pseudo.is_none())
        {
            inherited.refine(&rule.style);
        }

        state.copying.set(Some((self.0, self.1)));

        let copy = build(&state, self.0, width, window, cx);

        state.copying.set(None);

        let mut ghost = rooted();

        ghost.style().text.refine(&inherited.text);
        ghost.children(copy)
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
fn deferred_priority(node: &Node) -> Option<usize> {
    node.props
        .get("deferred")?
        .as_u64()
        .map(|priority| priority as usize)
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

    if node.hidden {
        return None;
    }

    // What is built as a copy keeps nothing and tells nobody: see `Ghost`.
    let copying = state.copying.get().is_some();

    let element = match node.kind.as_str() {
        // With an id it is text a screen reader reads, and that a button takes its name from.
        "raw" => gpui::Text::new((id as usize).into(), SharedString::from(node.text.clone()))
            .into_any_element(),
        "view" => {
            let children: Vec<_> = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width, window, cx))
                .collect();
            let enabled = node.flag("focusable") && !node.flag("disabled");
            let (focus, reveal) = focus(state, node, id, enabled, window, cx);
            // A View lays its children out in a column, as in React Native. GPUI's div is a block.
            let view = div()
                .flex()
                .flex_col()
                .id(id as usize)
                .when_some(focus, |view, focus| view.track_focus(&focus))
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
        // What floats over a view is not the view.
        "anchored" if copying => return None,
        "anchored" => {
            let children: Vec<_> = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width, window, cx))
                .collect();
            // It is painted over the rest of the window, so a press on it stops at it.
            let content = decorate(
                div().flex().flex_col().id(id as usize),
                state,
                node,
                id,
                window,
            )
            .block_mouse_except_scroll()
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
            let priority = deferred_priority(node).unwrap_or(0);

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
                        let mut element =
                            deferred(placed).with_priority(priority).into_any_element();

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
            // can be clicked. A copy hears nothing.
            let drawn = if said.links.is_empty() || copying {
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

            animated(paragraph.child(drawn), state, node, id)
        }
        "image" => {
            let fit = match node.props.get("objectFit").and_then(Json::as_str) {
                Some("cover") => ObjectFit::Cover,
                Some("fill") => ObjectFit::Fill,
                Some("none") => ObjectFit::None,
                Some("scale-down") => ObjectFit::ScaleDown,
                _ => ObjectFit::Contain,
            };

            // ponytail: an image in a `data:` URI has no `onLoad` or `onError`: it is read when
            // it is painted. Read it here and say how that went, if something needs to know.
            let image = match node.embedded() {
                Some(image) => img(ImageSource::Image(image)),
                None => {
                    let source = state.image(node);

                    let key = (source, node.max_pixels());

                    loaded(state, node, id, &key, window, cx);
                    img(move |window: &mut Window, cx: &mut App| {
                        let decoded = images::load(&key, window, cx)?;

                        Some(decoded.map(|(image, _)| image))
                    })
                }
            }
            .object_fit(fit);

            let image = decorate(image.id(id as usize), state, node, id, window);

            animated(image, state, node, id)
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
        // A field in a copy is its box and the text it shows. The field itself is drawn once.
        "textbox" if copying => {
            let text = state
                .inputs
                .borrow()
                .get(&id)
                .map(|input| input.read(cx).text());
            let field = div()
                .flex()
                .flex_col()
                .when(!node.flag("multiline"), Styled::justify_center)
                .id(id as usize);

            decorate(field, state, node, id, window)
                .children(text)
                .into_any_element()
        }
        "textbox" => {
            let input = state
                .inputs
                .borrow_mut()
                .entry(id)
                .or_insert_with(|| cx.new(|cx| TextBox::new(id, node, window, cx)))
                .clone();

            input.update(cx, |input, _| input.sync(node));

            let focus = ordered(input.read(cx).focus.clone(), node);

            state
                .focuses
                .borrow_mut()
                .entry(id)
                .or_insert_with(|| (focus.clone(), false));

            let multiline = node.flag("multiline");

            // A disabled field is not in the window's focus order and listens to nothing but the
            // wheel, so neither a click nor Tab reaches it. It gives the keyboard up if it had it.
            let enabled = !node.flag("disabled");

            obey(state, id, &focus, enabled, window, cx);

            let reveal = revealed(state, id, Some(&focus), window);

            let (keys, down, moved, up, out, wheel, edits) = (
                input.clone(),
                input.clone(),
                input.clone(),
                input.clone(),
                input.clone(),
                input.clone(),
                input.clone(),
            );
            // One line sits in the middle of a field that is taller than it, and many start at its
            // top, as in a browser. The I-beam goes on first, so a `cursor` in the field's own
            // style replaces it.
            let field = div()
                .flex()
                .flex_col()
                .when(!multiline, Styled::justify_center)
                .id(id as usize)
                .when(enabled, |field| {
                    field.cursor(CursorStyle::IBeam).track_focus(&focus)
                });

            // A password is not read out.
            let value = (!node.flag("secure")).then(|| input.read(cx).text());
            let field = field
                .when_some(value, |field, value| field.aria_value(value))
                .when_some(
                    node.props.get("placeholder").and_then(Json::as_str),
                    |field, placeholder| field.aria_placeholder(placeholder.to_owned()),
                );

            let field = decorate(field, state, node, id, window)
                .when(enabled, move |field| {
                    field
                        .on_key_down(move |event, window, cx| {
                            // A key the field does not use is left to the system, which types it.
                            if keys.update(cx, |input, cx| input.key(event, window, cx)) {
                                cx.stop_propagation();
                            }
                        })
                        .on_mouse_down(MouseButton::Left, move |event, window, cx| {
                            down.update(cx, |input, _| input.mouse_down(event, window));
                        })
                        .on_mouse_move(move |event, window, cx| {
                            moved.update(cx, |input, _| input.mouse_move(event.position, window));
                        })
                        .on_mouse_up(MouseButton::Left, move |_, _, cx| {
                            up.update(cx, |input, _| input.mouse_up());
                        })
                        .on_mouse_up_out(MouseButton::Left, move |_, _, cx| {
                            out.update(cx, |input, _| input.mouse_up());
                        })
                        // What the Edit menu and its shortcuts do, while this field has the keyboard.
                        .on_action(edit::<menu::Undo>(&edits, TextBox::undo))
                        .on_action(edit::<menu::Redo>(&edits, TextBox::redo))
                        .on_action(edit::<menu::Cut>(&edits, TextBox::cut))
                        .on_action(edit::<menu::Copy>(&edits, TextBox::copy))
                        .on_action(edit::<menu::Paste>(&edits, TextBox::paste))
                        .on_action(edit::<menu::SelectAll>(&edits, TextBox::select_all))
                })
                // A gesture belongs to the first thing it scrolls, as it does among views: the
                // field keeps its own from the views around it, and leaves theirs alone.
                .on_scroll(move |event, window, cx| {
                    let holder = scroll::holder();

                    if holder.is_some_and(|holder| holder != id) {
                        return;
                    }

                    if wheel.update(cx, |input, _| input.wheel(event, window)) {
                        scroll::hold(id);
                    } else if holder.is_none() {
                        return;
                    }

                    cx.stop_propagation();
                })
                .child(TextBoxElement(input))
                .into_any_element();

            scroll::wrap(field, id, None, reveal, None, None)
        }
        // A package's.
        _ => {
            let draw = node.draw?;

            // ponytail: a copy of one is its box and what is in it, with nothing the package
            // draws itself. Have the package draw the copy if that ever shows.
            if copying {
                let children: Vec<_> = node
                    .children
                    .iter()
                    .filter_map(|&child| build(state, child, width, window, cx))
                    .collect();

                return Some(
                    decorate(div().id(id as usize), state, node, id, window)
                        .children(children)
                        .into_any_element(),
                );
            }

            // In a place of its own, for what GPUI keeps by where in the code it was asked to.
            let element = window.with_id(id as usize, |window| {
                draw(crate::Node::new(state, id), window, cx)
            });
            let focus = state.focuses.borrow().get(&id).map(|(it, _)| it.clone());
            let reveal = revealed(state, id, focus.as_ref(), window);

            // Left if the package has not asked for a handle, with nothing to do it to.
            state
                .wanted
                .borrow_mut()
                .retain(|&(wanted, _)| wanted != id);

            scroll::wrap(element, id, None, reveal, listened(state, node, id), None)
        }
    };

    // GPUI paints in tree order. What it also has is a way to paint an element after the rest
    // of the window, in order of a priority, which is what `deferred` sets.
    Some(match deferred_priority(node).filter(|_| !copying) {
        Some(index) => deferred(element).with_priority(index).into_any_element(),
        None => element,
    })
}

/// The size JavaScript was last told a node has, if it listens for that.
fn listened(state: &State, node: &Node, id: u32) -> Option<scroll::Laid> {
    (state.copying.get().is_none() && node.hears("layout"))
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
    let copying = state.copying.get().is_some();
    let mut view = decorate(element, state, node, id, window);
    let drags = node.flag("drag") || node.props.contains_key("dragFiles");
    let sized = (drags && !copying).then(scroll::Laid::default);

    if let Some(sized) = &sized {
        view = draggable(view, state, node, id, sized.clone());
    }

    // GPUI scrolls a view along the axes its `overflow` says. What it does not do is
    // draw a thumb or tell anyone, so a view that scrolls is given a handle to follow.
    let overflow = view.style().overflow.clone();
    let axes = point(
        overflow.x == Some(Overflow::Scroll),
        overflow.y == Some(Overflow::Scroll),
    );
    // ponytail: a copy of a view that scrolls shows it from its start. Give the copy
    // the view's offset if that is ever dragged.
    let scroll = (!copying && (axes.x || axes.y)).then(|| {
        let scroll = state.scrolls.borrow_mut().entry(id).or_default().clone();

        *scroll.snaps.borrow_mut() = node
            .props
            .get("snapToOffsets")
            .and_then(Json::as_array)
            .into_iter()
            .flatten()
            .filter_map(|offset| offset.as_f64().map(|offset| offset as f32))
            .collect();

        scroll::Scroller {
            scroll,
            axes,
            bars: node.props.get("scrollbar") != Some(&Json::Bool(false)),
            listens: node.hears("scroll"),
        }
    });

    if let Some(scroller) = &scroll {
        view = view.track_scroll(&scroller.scroll.handle);
    }

    scroll::wrap(
        animated(view, state, node, id),
        id,
        scroll,
        reveal,
        laid,
        sized,
    )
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

/// A listener that has a text box do something when an action reaches it.
fn edit<A>(
    input: &Entity<TextBox>,
    act: fn(&mut TextBox, &mut Window, &mut Context<TextBox>),
) -> impl Fn(&A, &mut Window, &mut App) + 'static {
    let input = input.clone();

    move |_, window, cx| input.update(cx, |input, cx| act(input, window, cx))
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
    // takes those. The wheel still goes through, to the list under a row that sticks.
    let copying = state.copying.get();

    if deferred_priority(node).is_some() && copying.is_none() {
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

    // A disabled element is still one a screen reader finds, and a copy of one is not.
    // Where a paragraph is drawn by `InteractiveText`, that says the text itself, and the
    // paragraph is in the tree only if it has more to say.
    let said_within = node.kind == "paragraph"
        && a11y::role(node) == Some(Role::Label)
        && !node.props.keys().any(|name| name.starts_with("aria-"))
        && text::linked(state, node);

    if copying.is_none() && !said_within {
        element = a11y::describe(element, node);
    }

    // Before a disabled element is done with: its tooltip is often why it is disabled.
    let tip = node.children.iter().copied().find(|child| {
        state
            .nodes
            .get(child)
            .is_some_and(|child| child.kind == "tooltip")
    });

    if let Some(tip) = tip.filter(|_| copying.is_none()) {
        let build = move |_: &mut Window, cx: &mut App| AnyView::from(cx.new(|_| Tip(tip)));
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

    // A copy is the view at rest: its own styles and none of a state, and it hears nothing.
    // The one dragged is as big as it was and sits where the pointer has it, wherever its
    // margin or its `position` put the view.
    if let Some((root, size)) = copying {
        if let Some(size) = size.filter(|_| root == id) {
            element = element
                .w(size.width)
                .h(size.height)
                .m_0()
                .flex_none()
                .relative()
                .top_0()
                .left_0();
        }

        return element;
    }

    // The view whose menu is open wears its `:context-menu` styles over its own, and over those
    // of its other states: the pointer going back over it is not to undo them.
    let menu = conditional
        .remove(&Pseudo::ContextMenu)
        .filter(|_| state.menu.get().is_some_and(|(view, _)| view == id));

    if let Some(menu) = &menu {
        element.style().refine(menu);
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
        let known = keyboard(state, node, id, pseudo, window);

        if known == Some(false) {
            continue;
        }

        let menu = menu.clone();
        let refine = move |mut style: StyleRefinement| {
            style.refine(&refinement);

            if let Some(menu) = &menu {
                style.refine(menu);
            }

            style
        };

        if known.is_some() {
            let style = refine(StyleRefinement::default());

            element.style().refine(&style);
            continue;
        }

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
            // While something is dragged over a view that takes drops: what it would take, for
            // the one, and what it would not, for the other. GPUI asks for the style of each
            // thing in the air, so one answer does for both.
            // While anything is dragged over it: one of ours, or files from outside.
            Pseudo::DragOver => {
                let refine = Rc::new(refine);
                let ours = refine.clone();

                element
                    .drag_over::<Dragged>(move |style, _, _, _| ours(style))
                    .drag_over::<ExternalPaths>(move |style, _, _, _| refine(style))
            }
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
            Pseudo::Disabled
            | Pseudo::ContextMenu
            | Pseudo::FocusWithin
            | Pseudo::DragAccept
            | Pseudo::DragReject => element,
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
    if has("click") || has("mouseDown") || node.kind == "textbox" {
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
            let mut payload = mouse(id, "click", event.position(), event.modifiers());

            payload["clickCount"] = json!(event.click_count());
            emit(cx, "event", payload);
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
        element = element.on_mouse_down(
            MouseButton::Right,
            move |event: &MouseDownEvent, window, cx| {
                if PRESSED.get().is_some() {
                    return;
                }

                PRESSED.set(Some(id));
                // It wears its `:context-menu` styles from now, until its menu has come and gone.
                cx.global::<HostHandle>()
                    .0
                    .state
                    .borrow()
                    .menu
                    .set(Some((id, None)));
                window.refresh();
                emit(
                    cx,
                    "event",
                    mouse(id, "contextMenu", event.position, event.modifiers),
                );
            },
        );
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
    let duration = motion["duration"].as_f64().unwrap_or(0.).max(1.);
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
/// set the same property the spring has it. A copy is the view at rest and has neither.
fn animated<E: Styled + IntoElement + 'static>(
    element: E,
    state: &State,
    node: &Node,
    id: u32,
) -> AnyElement {
    if state.copying.get().is_some() {
        return element.into_any_element();
    }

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

/// Makes a `<View drag>` something to drag. `sized` is told how big the view is each time it is
/// laid out, for the copy of it that is dragged when it has no `dragPreview`.
fn draggable<E: StatefulInteractiveElement>(
    element: E,
    state: &State,
    node: &Node,
    id: u32,
    sized: scroll::Laid,
) -> E {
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
    // JavaScript keeps what is dragged from here on, whatever becomes of this view.
    let start = move |dragged: &Dragged, cx: &mut App| {
        let host = cx.global::<HostHandle>().0.clone();

        host.state.borrow().dragged.replace(dragged.0.clone());
        emit(cx, "event", json!({ "id": id, "type": "dragStart" }));
    };

    // GPUI draws what this gives by the pointer, and has nothing of its own to draw.
    let element = match preview {
        Some(preview) => element.on_drag(dragged, move |dragged, _, _, cx| {
            start(dragged, cx);
            cx.new(|_| Tip(preview))
        }),
        None => element.on_drag(dragged, move |dragged, _, _, cx| {
            start(dragged, cx);
            cx.new(|_| Ghost(id, sized.get()))
        }),
    };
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
    element.external_drag_payload(move |_: &Dragged, _, _| {
        Some(ExternalDragPayload::Files(FileDragPaths::new(
            files.iter().map(|path| (path.clone(), path.is_dir())),
        )))
    })
}

/// Tells JavaScript how loading an image went, once for each thing the image shows.
fn loaded(
    state: &State,
    node: &Node,
    id: u32,
    key: &images::Key,
    window: &mut Window,
    cx: &mut App,
) {
    let source = &key.0;
    let listens = node.hears("load") || node.hears("error");

    if !listens || state.loaded.borrow().get(&id) == Some(source) {
        return;
    }

    // Nothing yet while it loads. The image asks for another frame when that is over.
    let Some(result) = images::load(key, window, cx) else {
        return;
    };
    let (kind, mut event) = match result {
        // The file's size, whatever size it was decoded at.
        Ok((_, size)) => (
            "load",
            json!({ "width": size.width.0, "height": size.height.0 }),
        ),
        Err(error) => ("error", json!({ "message": error.to_string() })),
    };

    state.loaded.borrow_mut().insert(id, source.clone());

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
    if state.copying.get().is_some() {
        return (None, false);
    }

    let mut focuses = state.focuses.borrow_mut();

    // One that could take it before still has to give it up. Any other is done here, and asking
    // it for the keyboard changes nothing.
    if !enabled && !focuses.contains_key(&id) {
        let show = asked(state, id, Ask::Show);
        state
            .wanted
            .borrow_mut()
            .retain(|&(wanted, _)| wanted != id);

        return (None, show);
    }

    let (handle, _) = focuses
        .entry(id)
        .or_insert_with(|| (cx.focus_handle(), false));
    let handle = ordered(handle.clone(), node);

    obey(state, id, &handle, enabled, window, cx);

    let reveal = revealed(state, id, Some(&handle), window);

    (enabled.then_some(handle), reveal)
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
        // A component may take it by a press though it is disabled, until it is taken from it.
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
            let mut event = json!({ "id": id, "type": kind });

            if let Some(input) = state.inputs.borrow().get(&id) {
                event["value"] = input.read(cx).content().into();
            }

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

/// Gives this node the keyboard or takes it, if JavaScript asked that with its ref, and takes it
/// from one that may no longer have it.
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
    let blur = asked(state, id, Ask::Blur) || !enabled;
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

/// Whether a node is to come into view: it was asked to, or it has just been given the keyboard.
fn revealed(state: &State, id: u32, handle: Option<&FocusHandle>, window: &Window) -> bool {
    asked(state, id, Ask::Show)
        || scroll::following(window) && handle.is_some_and(|handle| handle.is_focused(window))
}

/// Whether JavaScript has asked this of this node with its ref. It is told once.
fn asked(state: &State, id: u32, ask: Ask) -> bool {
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
