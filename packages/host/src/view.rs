//! Builds GPUI elements from the node tree. This runs every frame a window is dirty, and never
//! calls into JavaScript: styles, breakpoints and hover states are all resolved here.

use std::{cell::Cell, collections::HashMap, ops::Range, rc::Rc, time::Duration};

use gpui::{
    Anchor, AnyView, AppContext, CursorStyle, DispatchPhase, Edges, Entity, FocusHandle,
    ImageSource, ImgResourceLoader, KeyDownEvent, KeyUpEvent, Keystroke, ObjectFit, Resource,
    ScrollEvent, StyledImage, WindowControlArea, anchored, px,
};
use gpui::{
    AnyElement, App, ClickEvent, Context, HighlightStyle, InteractiveElement, IntoElement,
    Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, Overflow, ParentElement,
    Pixels, Point, Render, SharedString, Size, StatefulInteractiveElement, StyleRefinement, Styled,
    StyledText, Window, WindowAppearance, canvas, deferred, div, img, point, svg,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    scroll, style,
    textbox::{self, TextBox, TextBoxElement},
    tree::{Ask, Node, Pseudo, State},
};

/// The root view of one window; `node` is the id of its `<Window>`. A reload changes it.
pub struct RootView {
    pub node: u32,
    /// The window's own hold on the keyboard, for when nothing in it has it.
    focus: FocusHandle,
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
    pub fn new(node: u32, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_window_bounds(window, |view, window, cx| {
            resized(cx, view.node, window.viewport_size());
            report(cx, view.node, window);
        })
        .detach();
        cx.observe_window_appearance(window, |view, window, cx| report(cx, view.node, window))
            .detach();
        cx.observe_window_activation(window, |view, window, cx| report(cx, view.node, window))
            .detach();

        Self {
            node,
            // First in the order Tab follows, whatever `tabIndex` the stops after it have.
            focus: cx.focus_handle().tab_index(isize::MIN),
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
        // ponytail: something focused that has left the tree still counts as having it, until a
        // press moves it.
        if window.focused(cx).is_none() {
            window.focus(&self.focus, cx);
        }

        // A press on anything that does not take focus gives the keyboard back to the window,
        // away from whatever had it, as in a browser: GPUI does that for an element with focus.
        let root = div()
            .size_full()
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

                    scroll::follow(window);
                    cx.stop_propagation();
                }
            });

        let Some(node) = state.nodes.get(&self.node) else {
            return root;
        };
        // Parsed by `components.tsx`, like every colour in a style.
        let background = node.props.get("backgroundColor").and_then(style::color);

        let children: Vec<_> = node
            .children
            .iter()
            .filter_map(|&child| build(&state, child, width, window, cx))
            .collect();

        scroll::followed(window);

        // Painted first, so it hears each wheel event before any view does.
        let wheel = canvas(
            |_, _, _| (),
            |_, (), window, _| {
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

        div().children(children)
    }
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

/// What a node's style gives a property at this window width. Only rules without a state count:
/// this is for what is decided here, before GPUI knows what the pointer is over.
fn declared<'a>(node: &'a Node, width: f32, property: &str) -> Option<&'a Json> {
    node.rules
        .iter()
        .filter(|rule| rule.pseudo.is_none() && rule.min_width <= width)
        .flat_map(|rule| &rule.declarations)
        .rfind(|(name, _)| name == property)
        .map(|(_, value)| value)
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

/// A node's `zIndex` at this window width, unless it is `auto` or not set.
fn z_index(node: &Node, width: f32) -> Option<usize> {
    declared(node, width, "zIndex")?
        .as_u64()
        .map(|index| index as usize)
}

fn build(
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

    let element = match node.kind.as_str() {
        "raw" => SharedString::from(node.text.clone()).into_any_element(),
        "view" => {
            let children: Vec<_> = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width, window, cx))
                .collect();
            // A View lays its children out in a column, as in React Native. GPUI's div is a block.
            let mut view = div().flex().flex_col().id(id as usize);
            let (focus, reveal) = focus(state, node, id, window, cx);

            if let Some(focus) = focus {
                view = view.track_focus(&focus);
            }

            let mut view = decorate(view, state, node, id, width);
            // GPUI scrolls a view along the axes its `overflow` says. What it does not do is
            // draw a thumb or tell anyone, so a view that scrolls is given a handle to follow.
            let overflow = view.style().overflow.clone();
            let axes = point(
                overflow.x == Some(Overflow::Scroll),
                overflow.y == Some(Overflow::Scroll),
            );
            let scroll = (axes.x || axes.y).then(|| {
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
                    bars: declared(node, width, "scrollbarWidth").and_then(Json::as_str)
                        != Some("none"),
                    listens: node.events.contains("scroll"),
                }
            });

            if let Some(scroller) = &scroll {
                view = view.track_scroll(&scroller.scroll.handle);
            }

            let laid = node
                .events
                .contains("layout")
                .then(|| state.laid.borrow_mut().entry(id).or_default().clone());

            scroll::wrap(
                view.children(children).into_any_element(),
                id,
                scroll,
                reveal,
                laid,
            )
        }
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
                width,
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
            let priority = z_index(node, width).unwrap_or(0);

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
            let (mut text, mut highlights) = (String::new(), Vec::new());

            collect_text(state, node, width, &mut text, &mut highlights);

            decorate(div().id(id as usize), state, node, id, width)
                .child(StyledText::new(text).with_highlights(highlights))
                .into_any_element()
        }
        "image" => {
            let source = state.image(node);
            let fit = match declared(node, width, "objectFit").and_then(Json::as_str) {
                Some("cover") => ObjectFit::Cover,
                Some("fill") => ObjectFit::Fill,
                Some("none") => ObjectFit::None,
                Some("scale-down") => ObjectFit::ScaleDown,
                _ => ObjectFit::Contain,
            };

            loaded(state, node, id, &source, window, cx);

            let image = img(ImageSource::Resource(source)).object_fit(fit);

            decorate(image.id(id as usize), state, node, id, width).into_any_element()
        }
        // GPUI's `svg`: a drawing in one colour, which is the text colour where it is. That is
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

            // GPUI's own takes the colour it is given and none from around it, so it is made
            // once the colour here is known, which is when this is about to be painted.
            let drawn = canvas(
                move |bounds, window, cx| {
                    let mut drawing = svg()
                        .data(document.as_bytes())
                        .size_full()
                        .text_color(window.text_style().color)
                        .into_any_element();

                    drawing.prepaint_as_root(bounds.origin, bounds.size.into(), window, cx);
                    drawing
                },
                |_, mut drawing, window, cx| drawing.paint(window, cx),
            )
            .size_full();

            decorate(element, state, node, id, width)
                .child(drawn)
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
            let multiline = node.flag("multiline");

            // A disabled field is not in the window's focus order and listens to nothing but the
            // wheel, so neither a click nor Tab reaches it. It gives the keyboard up if it had it.
            let enabled = !node.flag("disabled");

            let reveal = obey(state, id, &focus, enabled, window, cx);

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

            let field = decorate(field, state, node, id, width)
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
                        .on_action(edit::<textbox::Undo>(&edits, TextBox::undo))
                        .on_action(edit::<textbox::Redo>(&edits, TextBox::redo))
                        .on_action(edit::<textbox::Cut>(&edits, TextBox::cut))
                        .on_action(edit::<textbox::Copy>(&edits, TextBox::copy))
                        .on_action(edit::<textbox::Paste>(&edits, TextBox::paste))
                        .on_action(edit::<textbox::SelectAll>(&edits, TextBox::select_all))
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

            scroll::wrap(field, id, None, reveal, None)
        }
        _ => return None,
    };

    // GPUI paints in tree order and has no z-index. What it has is a way to paint an element
    // after the rest of the window, in order of a priority, which is what `zIndex` sets.
    Some(match z_index(node, width) {
        Some(index) => deferred(element).with_priority(index).into_any_element(),
        None => element,
    })
}

/// A listener that has a text box do something when an action reaches it.
fn edit<A>(
    input: &Entity<TextBox>,
    act: fn(&mut TextBox, &mut Window, &mut Context<TextBox>),
) -> impl Fn(&A, &mut Window, &mut App) + 'static {
    let input = input.clone();

    move |_, window, cx| input.update(cx, |input, cx| act(input, window, cx))
}

/// Flattens a `<Text>` and the `<Text>`s nested in it into one string plus styled ranges.
fn collect_text(
    state: &State,
    node: &Node,
    width: f32,
    text: &mut String,
    highlights: &mut Vec<(Range<usize>, HighlightStyle)>,
) {
    for child in node.children.iter().filter_map(|id| state.nodes.get(id)) {
        if child.kind == "raw" {
            text.push_str(&child.text);
            continue;
        }

        // What its tooltip shows is not part of what a `<Text>` says.
        if child.kind == "tooltip" {
            continue;
        }

        let start = text.len();

        collect_text(state, child, width, text, highlights);

        let mut style = StyleRefinement::default();
        let mut background = None;

        for rule in child
            .rules
            .iter()
            .filter(|rule| rule.pseudo.is_none() && rule.min_width <= width)
        {
            for (property, value) in &rule.declarations {
                style::apply(&mut style, property, value);

                if property == "backgroundColor" {
                    background = style::color(value);
                }
            }
        }

        let highlight = HighlightStyle {
            color: style.text.color,
            font_weight: style.text.font_weight,
            font_style: style.text.font_style,
            background_color: background,
            underline: style.text.underline,
            strikethrough: style.text.strikethrough,
            ..Default::default()
        };

        // An inner <Text> is collected before its parent, so its range comes first and wins.
        highlights.push((start..text.len(), highlight));
    }
}

/// Applies a node's styles and events to its element.
fn decorate<E: Styled + StatefulInteractiveElement>(
    mut element: E,
    state: &State,
    node: &Node,
    id: u32,
    width: f32,
) -> E {
    let mut conditional: HashMap<Pseudo, Vec<(String, Json)>> = HashMap::new();
    // The group each of `GroupHover` and `GroupActive` is about. `style.ts` lets a style name
    // one for each.
    let mut groups: HashMap<Pseudo, &str> = HashMap::new();
    let mut adjusted = Vec::new();

    // GPUI gives a press, and the pointer being there, to everything under the pointer. What
    // is painted over the rest of the window is in front of it, as it is in a browser, so it
    // takes those. The wheel still goes through, to the list under a row that sticks.
    if z_index(node, width).is_some() {
        element = element.block_mouse_except_scroll();
    }

    // Rules are ordered narrowest breakpoint first, so a wider one that matches overrides it.
    for rule in node.rules.iter().filter(|rule| rule.min_width <= width) {
        match rule.pseudo {
            Some(pseudo) => {
                groups.insert(pseudo, rule.group.as_deref().unwrap_or(GROUP));
                conditional
                    .entry(pseudo)
                    .or_default()
                    .extend(rule.declarations.iter().cloned());
            }
            None => {
                for (property, value) in &rule.declarations {
                    style::apply(element.style(), property, value);

                    if style::adjusts(property) {
                        adjusted.push((property.clone(), value.clone()));
                    }
                }
            }
        }
    }

    // Before a disabled element is done with: its tooltip is often why it is disabled.
    let tip = node.children.iter().copied().find(|child| {
        state
            .nodes
            .get(child)
            .is_some_and(|child| child.kind == "tooltip")
    });

    if let Some(tip) = tip {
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
    let disabled = conditional.remove(&Pseudo::Disabled).unwrap_or_default();

    if node.flag("disabled") {
        for (property, value) in &disabled {
            style::apply(element.style(), property, value);
        }

        return element;
    }

    // The view whose menu is open wears its `:context-menu` styles over its own, and over those
    // of its other states: the pointer going back over it is not to undo them.
    let menu = Rc::new(
        conditional
            .remove(&Pseudo::ContextMenu)
            .filter(|_| state.menu.get().is_some_and(|(view, _)| view == id))
            .unwrap_or_default(),
    );

    for (property, value) in menu.iter() {
        style::apply(element.style(), property, value);
    }

    for (pseudo, declarations) in conditional {
        let adjusted = adjusted.clone();
        let menu = menu.clone();
        // The base style's underline or truncation goes in first, so that `:hover` can adjust it.
        let refine = move |mut style: StyleRefinement| {
            for (property, value) in adjusted.iter().chain(&declarations).chain(menu.iter()) {
                style::apply(&mut style, property, value);
            }

            style
        };

        element = match pseudo {
            Pseudo::Hover => element.hover(refine),
            Pseudo::Active => element.active(refine),
            Pseudo::Focus => element.focus(refine),
            Pseudo::FocusVisible => element.focus_visible(refine),
            Pseudo::FocusWithin => element.in_focus(refine),
            Pseudo::GroupHover => element.group_hover(groups[&pseudo].to_owned(), refine),
            Pseudo::GroupActive => element.group_active(groups[&pseudo].to_owned(), refine),
            // Taken out above.
            Pseudo::Disabled | Pseudo::ContextMenu => element,
        };
    }

    match node.props.get("group") {
        Some(Json::Bool(true)) => element = element.group(GROUP),
        Some(Json::String(name)) => element = element.group(name.clone()),
        _ => {}
    }

    let has = |event: &str| node.events.contains(event);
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
                    if PRESSED.get().is_some_and(|by| by != id) {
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

/// Tells JavaScript how loading an image went, once for each thing the image shows.
fn loaded(
    state: &State,
    node: &Node,
    id: u32,
    source: &Resource,
    window: &mut Window,
    cx: &mut App,
) {
    let listens = node.events.contains("load") || node.events.contains("error");

    if !listens || state.loaded.borrow().get(&id) == Some(source) {
        return;
    }

    // Nothing yet while it loads. The image asks for another frame when that is over.
    let Some(result) = window.get_asset::<ImgResourceLoader>(source, cx) else {
        return;
    };
    let (kind, mut event) = match result {
        Ok(image) => {
            let size = image.size(0);

            (
                "load",
                json!({ "width": size.width.0, "height": size.height.0 }),
            )
        }
        Err(error) => ("error", json!({ "message": error.to_string() })),
    };

    state.loaded.borrow_mut().insert(id, source.clone());

    if node.events.contains(kind) {
        event["id"] = id.into();
        event["type"] = kind.into();
        // After the frame: JavaScript may answer with a commit, and the tree is borrowed.
        cx.defer(move |cx| emit(cx, "event", event));
    }
}

/// The focus handle of a view that can take the keyboard. It is kept from frame to frame, so that
/// JavaScript can send the keyboard to it, and can be told when it comes and goes. With it,
/// whether the view is to come into view, which any view can be asked to.
fn focus(
    state: &State,
    node: &Node,
    id: u32,
    window: &mut Window,
    cx: &mut App,
) -> (Option<FocusHandle>, bool) {
    let enabled = node.flag("focusable") && !node.flag("disabled");
    let mut focuses = state.focuses.borrow_mut();

    // One that could take it before still has to give it up and say so. Any other is done here,
    // and asking it for the keyboard changes nothing.
    if !enabled && !focuses.contains_key(&id) {
        return (None, asked(state, id) == Some(Ask::Show));
    }

    let (handle, had) = focuses
        .entry(id)
        .or_insert_with(|| (cx.focus_handle(), false));
    let handle = ordered(handle.clone(), node);

    let reveal = obey(state, id, &handle, enabled, window, cx);

    // As for a text box, a view in a window behind another does not have the keyboard.
    let has = handle.is_focused(window) && window.is_window_active();

    if has != *had {
        *had = has;

        let kind = if has { "focus" } else { "blur" };

        if node.events.contains(kind) {
            // After the frame: JavaScript may answer with a commit, and the tree is borrowed.
            cx.defer(move |cx| emit(cx, "event", json!({ "id": id, "type": kind })));
        }
    }

    (enabled.then_some(handle), reveal)
}

/// A focus handle given a node's `tabIndex`, which is HTML's: below zero and Tab passes it
/// over, zero or none and it comes where it is in the tree, above zero and it comes before all
/// of those, lowest first.
fn ordered(handle: FocusHandle, node: &Node) -> FocusHandle {
    let index = node
        .props
        .get("tabIndex")
        .and_then(Json::as_i64)
        .unwrap_or(0) as isize;

    handle
        .tab_stop(index >= 0)
        .tab_index(if index > 0 { isize::MIN + index } else { 0 })
}

/// Does what JavaScript asked of this node with its ref, if it asked, and takes the keyboard
/// from one that may no longer have it. Returns whether the node is to come into view: when it
/// was asked to, and when JavaScript or Tab has just given it the keyboard.
fn obey(
    state: &State,
    id: u32,
    handle: &FocusHandle,
    enabled: bool,
    window: &mut Window,
    cx: &mut App,
) -> bool {
    let asked = asked(state, id);

    if enabled && asked == Some(Ask::Focus) {
        window.focus(handle, cx);
    } else if handle.is_focused(window) && (!enabled || asked == Some(Ask::Blur)) {
        window.blur(cx);
    }

    asked == Some(Ask::Show)
        || handle.is_focused(window) && (asked == Some(Ask::Focus) || scroll::following(window))
}

/// What JavaScript has asked of this node with its ref, if anything. It is told once.
fn asked(state: &State, id: u32) -> Option<Ask> {
    let (_, ask) = state.wanted.get().filter(|&(wanted, _)| wanted == id)?;

    state.wanted.set(None);

    Some(ask)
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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::z_index;
    use crate::tree::{Node, Pseudo, Rule};

    fn rule(pseudo: Option<Pseudo>, min_width: f32, index: serde_json::Value) -> Rule {
        Rule {
            pseudo,
            group: None,
            min_width,
            declarations: vec![("zIndex".to_owned(), index)],
        }
    }

    #[test]
    fn z_index_follows_the_window_width_and_ignores_states() {
        let node = Node {
            rules: vec![
                rule(None, 0., json!(2)),
                rule(Some(Pseudo::Hover), 0., json!(9)),
                rule(None, 768., json!("auto")),
                rule(None, 1024., json!(5)),
            ],
            ..Default::default()
        };

        assert_eq!(z_index(&node, 500.), Some(2));
        assert_eq!(z_index(&node, 800.), None);
        assert_eq!(z_index(&node, 1200.), Some(5));
        assert_eq!(z_index(&Node::default(), 1200.), None);
    }
}
