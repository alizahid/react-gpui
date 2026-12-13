//! Builds GPUI elements from the node tree. This runs every frame a window is dirty, and never
//! calls into JavaScript: styles, breakpoints and hover states are all resolved here.

use std::{collections::HashMap, ops::Range, path::PathBuf};

use gpui::{
    AnyElement, App, ClickEvent, Context, HighlightStyle, InteractiveElement, IntoElement,
    Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent, ParentElement, Pixels,
    Point, Render, SharedString, StatefulInteractiveElement, StyleRefinement, Styled, StyledText,
    Window, deferred, div, img, rgba,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{HostHandle, emit},
    style,
    tree::{Node, Pseudo, State},
};

/// The root view of one window; `node` is the id of its `<Window>`.
pub struct RootView {
    node: u32,
}

impl RootView {
    pub fn new(node: u32, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_window_bounds(window, move |_, window, cx| {
            let size = window.viewport_size();

            emit(cx, "event", json!({ "id": node, "type": "resize", "width": f32::from(size.width), "height": f32::from(size.height) }));
        })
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
        let background = node
            .props
            .get("backgroundColor")
            .and_then(Json::as_str)
            .and_then(hex);

        root.when_some(background, |root, color| root.bg(rgba(color)))
            .children(
                node.children
                    .iter()
                    .filter_map(|&child| build(&state, child, width)),
            )
    }
}

use gpui::prelude::FluentBuilder;

/// `<Window backgroundColor>` is the one colour that reaches the host unparsed.
/// ponytail: hex only here; route it through `parseColor` in `components.tsx` to take any CSS colour.
fn hex(color: &str) -> Option<u32> {
    let digits = color.strip_prefix('#')?;

    match digits.len() {
        6 => u32::from_str_radix(digits, 16)
            .ok()
            .map(|rgb| rgb << 8 | 0xff),
        8 => u32::from_str_radix(digits, 16).ok(),
        _ => None,
    }
}

fn build(state: &State, id: u32, width: f32) -> Option<AnyElement> {
    let node = state.nodes.get(&id)?;

    if node.hidden {
        return None;
    }

    Some(match node.kind.as_str() {
        "raw" => SharedString::from(node.text.clone()).into_any_element(),
        "view" => {
            let children = node
                .children
                .iter()
                .filter_map(|&child| build(state, child, width));
            // A View lays its children out in a column, as in React Native. GPUI's div is a block.
            let view = decorate(div().flex().flex_col().id(id as usize), node, id, width)
                .children(children);

            if node.flag("deferred") {
                deferred(view).into_any_element()
            } else {
                view.into_any_element()
            }
        }
        "paragraph" => {
            let (mut text, mut highlights) = (String::new(), Vec::new());

            collect_text(state, node, width, &mut text, &mut highlights);

            decorate(div().id(id as usize), node, id, width)
                .child(StyledText::new(text).with_highlights(highlights))
                .into_any_element()
        }
        "image" => {
            let source = PathBuf::from(
                node.props
                    .get("src")
                    .and_then(Json::as_str)
                    .unwrap_or_default(),
            );

            decorate(img(source).id(id as usize), node, id, width).into_any_element()
        }
        _ => return None,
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
