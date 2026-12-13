//! Builds GPUI elements from the node tree. This runs every frame a window is dirty, and never
//! calls into JavaScript: styles, breakpoints and hover states are all resolved here.

use std::{collections::HashMap, ops::Range};

use gpui::{
    AnyElement, App, ClickEvent, Context, HighlightStyle, InteractiveElement, IntoElement,
    Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, ParentElement, Pixels,
    Point, Render, SharedString, Size, StatefulInteractiveElement, StyleRefinement, Styled,
    StyledText, Window, WindowAppearance, deferred, div, img,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    style,
    tree::{Node, Pseudo, State},
};

/// The root view of one window; `node` is the id of its `<Window>`. A reload changes it.
pub struct RootView {
    pub node: u32,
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

        Self { node }
    }
}

impl Render for RootView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let host = cx.global::<HostHandle>().0.clone();
        let state = host.state.borrow();
        let width = f32::from(window.viewport_size().width);
        let root = div().size_full();

        let Some(node) = state.nodes.get(&self.node) else {
            return root;
        };
        // Parsed by `components.tsx`, like every colour in a style.
        let background = node.props.get("backgroundColor").and_then(style::color);

        root.when_some(background, |root, color| root.bg(color))
            .children(
                node.children
                    .iter()
                    .filter_map(|&child| build(&state, child, width)),
            )
    }
}

use gpui::prelude::FluentBuilder;

/// A node's `zIndex` at this window width, unless it is `auto` or not set. Only rules without a
/// state count: what paints last is decided here, before GPUI knows what the pointer is over.
fn z_index(node: &Node, width: f32) -> Option<usize> {
    node.rules
        .iter()
        .filter(|rule| rule.pseudo.is_none() && rule.min_width <= width)
        .flat_map(|rule| &rule.declarations)
        .rfind(|(property, _)| property == "zIndex")?
        .1
        .as_u64()
        .map(|index| index as usize)
}

fn build(state: &State, id: u32, width: f32) -> Option<AnyElement> {
    let node = state.nodes.get(&id)?;

    if node.hidden {
        return None;
    }

    let element = match node.kind.as_str() {
        "raw" => SharedString::from(node.text.clone()).into_any_element(),
        "view" => {
            let children = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width));
            // A View lays its children out in a column, as in React Native. GPUI's div is a block.
            decorate(div().flex().flex_col().id(id as usize), node, id, width)
                .children(children)
                .into_any_element()
        }
        "paragraph" => {
            let (mut text, mut highlights) = (String::new(), Vec::new());

            collect_text(state, node, width, &mut text, &mut highlights);

            decorate(div().id(id as usize), node, id, width)
                .child(StyledText::new(text).with_highlights(highlights))
                .into_any_element()
        }
        "image" => {
            decorate(img(state.image(node)).id(id as usize), node, id, width).into_any_element()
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
    node: &Node,
    id: u32,
    width: f32,
) -> E {
    let mut conditional: HashMap<Pseudo, Vec<(String, Json)>> = HashMap::new();
    let mut adjusted = Vec::new();

    // Rules are ordered narrowest breakpoint first, so a wider one that matches overrides it.
    for rule in node.rules.iter().filter(|rule| rule.min_width <= width) {
        match rule.pseudo {
            Some(pseudo) => conditional
                .entry(pseudo)
                .or_default()
                .extend(rule.declarations.iter().cloned()),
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

    if node.flag("focusable") {
        element = element.focusable();
    }

    for (pseudo, declarations) in conditional {
        let adjusted = adjusted.clone();
        // The base style's underline or truncation goes in first, so that `:hover` can adjust it.
        let refine = move |mut style: StyleRefinement| {
            for (property, value) in adjusted.iter().chain(&declarations) {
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
        };
    }

    let has = |event: &str| node.events.contains(event);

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

fn mouse(id: u32, kind: &str, position: Point<Pixels>, modifiers: Modifiers) -> Json {
    json!({
        "id": id,
        "type": kind,
        "x": f32::from(position.x),
        "y": f32::from(position.y),
        "modifiers": {
            "shift": modifiers.shift,
            "control": modifiers.control,
            "alt": modifiers.alt,
            // Command on macOS, Control elsewhere: the key shortcuts are made with on each.
            "meta": if cfg!(target_os = "macos") { modifiers.platform } else { modifiers.control },
        },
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
