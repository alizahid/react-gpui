//! What every chart is: a plot of gpui-base's that fills a box of the app's, says what is under the
//! pointer, has the app's tooltip there, and lets a screen reader read what is drawn.

use std::{cell::Cell, rc::Rc};

use gpui_base::plot::{
    PathCaches, Plot, PlotElement, PlotHover, TooltipState,
    label::{measure_text_width, truncate_text_to_width},
};
use react_gpui::{
    Json, Node, background,
    gpui::{
        Anchor, AnyElement, App, Axis, Background, Bounds, ElementId, InteractiveElement,
        IntoElement, ParentElement, Pixels, Point, Role, SharedString, Size,
        StatefulInteractiveElement, Styled, Window, accesskit, anchored, deferred, div, point,
        prelude::FluentBuilder, px, size,
    },
    json,
};

/// What one kind of chart draws. Places are from the chart's own corner.
pub trait Drawing: 'static {
    /// Works out where everything goes in a box of this size.
    fn lay(&mut self, size: Size<f32>, window: &mut Window);

    /// Which row, or slice, is at a place.
    fn under(&self, at: Point<f32>) -> Option<usize>;

    /// Where what is said of one goes, with the pointer at a place.
    fn spot(&self, _index: usize, at: Point<f32>) -> Point<f32> {
        at
    }

    fn paint(
        &self,
        bounds: Bounds<Pixels>,
        paths: &mut PathCaches,
        window: &mut Window,
        cx: &mut App,
    );
}

/// What in a chart the chart has a place for. The rest is drawn over it.
const PARTS: [&str; 3] = ["ui.chart-axis", "ui.chart-part", "ui.chart-tooltip"];

/// What is kept of the pointer.
#[derive(Clone, Default)]
struct Pointer {
    /// What JavaScript was last told is under it.
    told: Rc<Cell<Option<usize>>>,
    /// It has left the window, which gpui-base does not hear of.
    away: Rc<Cell<bool>>,
}

struct Figure<D> {
    node: Node,
    drawing: D,
    /// Whether anybody wants to know what is under the pointer.
    live: bool,
    pointer: Pointer,
}

impl<D: Drawing> IntoElement for Figure<D> {
    type Element = PlotElement<Self>;

    fn into_element(self) -> Self::Element {
        PlotElement::new(self)
    }
}

impl<D: Drawing> Plot for Figure<D> {
    fn id(&self) -> Option<ElementId> {
        Some("plot".into())
    }

    fn interactive(&self) -> bool {
        self.live
    }

    fn prepaint(
        &mut self,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<AnyElement> {
        self.drawing.lay(bounds.size.map(f32::from), window);

        // What it says is of what JavaScript was told of a frame ago, and so it goes by that. The
        // pointer can have left since.
        let mut children = self.node.children(cx);

        children.retain(|child| self.live && child.is("ui.chart-tooltip", cx));
        children
            .into_iter()
            .filter_map(|tooltip| {
                let index = tooltip.prop("index", cx).as_u64()? as usize;
                let from = bounds.origin;
                let at = Some(window.mouse_position()).filter(|at| bounds.contains(at))? - from;
                let spot = self.drawing.spot(index, at.map(f32::from)).map(px) + from;
                let mut element = floating(tooltip, spot, window, cx)?;

                // As wide as what is in it, and not only as the chart.
                element.prepaint_as_root(from, window.viewport_size().into(), window, cx);
                Some(element)
            })
            .collect()
    }

    fn tooltip_state(&self, at: Point<Pixels>, _: Bounds<Pixels>, _: &App) -> Option<TooltipState> {
        if self.pointer.away.get() {
            return None;
        }

        let index = self.drawing.under(at.map(f32::from))?;

        Some(TooltipState::new(index, at, Vec::new()))
    }

    fn hover(&mut self, hover: Option<&PlotHover>, _: &mut Window, cx: &mut App) {
        let index = hover
            .filter(|hover| hover.is_hovered())
            .map(|hover| hover.state().index);

        if self.pointer.told.replace(index) != index {
            self.node.send("hover", json!({ "index": index }), cx);
        }
    }

    fn paint(&mut self, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
        PathCaches::for_paint("paths", window, cx).update(cx, |paths, cx| {
            self.drawing.paint(bounds, paths, window, cx);
        });
    }
}

/// The app's tooltip, beside a place in the window and over all that is in it.
fn floating(
    node: Node,
    at: Point<Pixels>,
    window: &mut Window,
    cx: &mut App,
) -> Option<AnyElement> {
    let (side, align) = (node.prop("side", cx), node.prop("align", cx));
    let by = px(node.prop("offset", cx).as_f64().unwrap_or(8.) as f32);
    let (axis, offset) = match side.as_str() {
        Some("top") => (Axis::Vertical, point(px(0.), -by)),
        Some("bottom") => (Axis::Vertical, point(px(0.), by)),
        Some("left") => (Axis::Horizontal, point(-by, px(0.))),
        _ => (Axis::Horizontal, point(by, px(0.))),
    };
    let corner = match (side.as_str(), align.as_str()) {
        (Some("top" | "left"), Some("start")) => Anchor::TopLeft,
        (Some("top"), Some("end")) => Anchor::TopRight,
        (Some("top"), _) => Anchor::TopCenter,
        (Some("bottom"), Some("start")) | (Some("left"), Some("end")) => Anchor::BottomLeft,
        (Some("bottom"), None | Some("center")) => Anchor::BottomCenter,
        (Some("left"), _) => Anchor::LeftCenter,
        (_, Some("start")) => Anchor::TopRight,
        (_, Some("end")) => Anchor::BottomRight,
        _ => Anchor::RightCenter,
    };
    let placed = anchored()
        .attach(Bounds::new(at, Size::default()), corner)
        .anchor(corner.other_side_along(axis))
        .offset(offset)
        .child(node.draw(window, cx)?);

    Some(deferred(placed).into_any_element())
}

/// What a `ChartTooltip` is: a view, which the chart it is in puts in its place.
pub fn tooltip(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let view = div()
        .id(node.id())
        .flex()
        .flex_col()
        .children(node.contents(window, cx));

    node.view(view, window, cx)
}

/// A part of a chart, which the chart draws itself.
pub fn part(_: Node, _: &mut Window, _: &mut App) -> AnyElement {
    div().into_any_element()
}

pub fn figure(node: Node, drawing: impl Drawing, window: &mut Window, cx: &mut App) -> AnyElement {
    let pointer = node.keep(cx, |_| Pointer::default());
    let (left, back) = (pointer.away.clone(), pointer.away.clone());
    // One line for each row, for a screen reader alone.
    let said = window
        .is_a11y_active()
        .then(|| strings(&node.prop("said", cx)));
    let plot = Figure {
        node,
        drawing,
        // Two in one place would both say what is under the pointer.
        live: node.flag("live", cx) && !node.copied(cx),
        pointer,
    };
    let mut over = node.children(cx);

    over.retain(|child| !PARTS.iter().any(|part| child.is(part, cx)));

    let over: Vec<_> = over
        .into_iter()
        .filter_map(|child| child.draw(window, cx))
        .collect();
    let plot = div()
        .id("figure")
        .relative()
        .flex_1()
        .size_full()
        .on_mouse_move(move |_, _, _| back.set(false))
        .on_mouse_exit(move |_, window, _| {
            left.set(true);
            window.refresh();
        })
        // Not on the chart itself, which is one of the app's to say things of.
        .when_some(said, |plot, said| {
            plot.role(Role::Group).a11y_synthetic_children(move |tree| {
                for (index, line) in said.iter().enumerate() {
                    let mut row = accesskit::Node::new(Role::Label);

                    row.set_value(line.to_string());
                    if let Some(bounds) = tree.parent_node().bounds() {
                        row.set_bounds(bounds);
                    }
                    tree.push_child(tree.synthetic_node_id(index), row);
                }
            })
        })
        .child(plot)
        .when(!over.is_empty(), |plot| {
            plot.child(
                div()
                    .absolute()
                    .top_0()
                    .left_0()
                    .size_full()
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_center()
                    .children(over),
            )
        });
    let element = div()
        .id(node.id())
        .role(Role::Figure)
        .flex()
        .flex_col()
        .child(plot);

    node.view(element, window, cx)
}

/// A list of numbers, each of which can be missing.
pub fn numbers(value: &Json) -> Vec<Option<f64>> {
    let values = value.as_array().into_iter().flatten();

    values.map(Json::as_f64).collect()
}

/// A list of what to fill with, each of which can be missing.
pub fn fills(value: &Json) -> Vec<Option<Background>> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .map(background)
        .collect()
}

/// A list of texts, each on one line: GPUI stops the app over a line that is two.
pub fn strings(value: &Json) -> Vec<SharedString> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .map(|text| {
            text.as_str()
                .unwrap_or_default()
                .replace(['\n', '\r'], " ")
                .into()
        })
        .collect()
}

/// How many labels to go on by, so that no two of those that are left are over each other.
pub fn apart(labels: &[Bounds<f32>], room: f32) -> usize {
    (1..labels.len())
        .find(|&by| {
            let left: Vec<_> = labels.iter().step_by(by).collect();

            left.windows(2).all(|two| {
                !two[0]
                    .dilate(room / 2.)
                    .intersects(&two[1].dilate(room / 2.))
            })
        })
        .unwrap_or(labels.len().max(1))
}

pub fn boxed(x: f32, y: f32, width: f32, height: f32) -> Bounds<f32> {
    Bounds::new(point(x, y), size(width, height))
}

/// A box in the chart, in the window.
pub fn inside(part: Bounds<f32>, bounds: Bounds<Pixels>) -> Bounds<Pixels> {
    part.map(px) + bounds.origin
}

/// How the text of a chart is written.
pub struct Written {
    pub size: f32,
}

impl Written {
    pub fn new(window: &Window) -> Self {
        let size = window.text_style().font_size;

        Self {
            size: size.to_pixels(window.rem_size()).into(),
        }
    }

    pub fn fit_all(
        &self,
        labels: &[SharedString],
        room: f32,
        window: &mut Window,
    ) -> Vec<(SharedString, f32)> {
        labels
            .iter()
            .map(|label| self.fit(label, room, window))
            .collect()
    }

    /// A label, cut short where it would take more room than this, and how wide it is.
    pub fn fit(&self, text: &SharedString, room: f32, window: &mut Window) -> (SharedString, f32) {
        // Without any, gpui-base leaves the text as it is.
        if room <= 0. {
            return Default::default();
        }

        let text = truncate_text_to_width(text, px(self.size), room, window);
        let width = measure_text_width(&text, px(self.size), window);

        (text, width)
    }
}
