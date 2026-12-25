//! What flows from where to where: gpui-base's layout of nodes and of the links between them.

use gpui_base::plot::{
    PathCaches, PlotLabel, ShapeKey,
    label::Text,
    shape::{Sankey, SankeyGraph, SankeyLink, sankey_link_path},
};
use react_gpui::{
    Node,
    gpui::{
        AnyElement, App, Background, Bounds, Pixels, Point, SharedString, Size, Window, fill,
        point, px,
    },
};

use crate::figure::{Drawing, Written, boxed, figure, fills, inside, numbers, strings};

struct Flow {
    names: Vec<SharedString>,
    /// Those of the nodes, and then those of the links, as they are counted everywhere.
    fills: Vec<Option<Background>>,
    /// The links that carry something, each with which of them all it is.
    links: Vec<(usize, SankeyLink)>,
    node_width: f32,
    gap: f32,
    graph: SankeyGraph,
    labels: Vec<(Bounds<f32>, SharedString)>,
}

impl Drawing for Flow {
    fn lay(&mut self, size: Size<f32>, window: &mut Window) {
        let links: Vec<_> = self.links.iter().map(|(_, link)| *link).collect();

        // JavaScript has thrown if a node is missing or after itself, so what is left is no links.
        if links.is_empty() || size.width <= self.node_width || size.height <= 0. {
            return;
        }

        self.graph = Sankey::new()
            .node_width(self.node_width)
            .node_padding(self.gap)
            .size(size.width, size.height)
            .layout(self.names.len(), &links)
            .unwrap_or_default();

        let text = Written::new(window);
        let em = text.size;
        let last = self.graph.layer_count().saturating_sub(1).max(1);
        let between = (size.width - self.node_width) / last as f32 - self.node_width;

        for node in self.graph.nodes.iter().filter(|node| node.value > 0.) {
            let (label, width) = text.fit(&self.names[node.index], between - em, window);
            // After its node, but for those in the last column, which have nothing after them.
            let left = if node.layer == last {
                node.x0 - em / 2. - width
            } else {
                node.x1 + em / 2.
            };
            let place = boxed(left, (node.y0 + node.y1 - em) / 2., width, em);

            // Nodes next to nothing high are closer than text can be.
            if self
                .labels
                .iter()
                .all(|(there, _)| !there.intersects(&place))
            {
                self.labels.push((place, label));
            }
        }
    }

    fn under(&self, at: Point<f32>) -> Option<usize> {
        let node = self.graph.nodes.iter().find(|node| {
            boxed(node.x0, node.y0, node.x1 - node.x0, node.y1 - node.y0).contains(&at)
        });

        if let Some(node) = node {
            return Some(node.index);
        }

        // The last is on top of the others.
        let link = self.graph.links.iter().rfind(|link| {
            let from = self.graph.nodes[link.source].x1;
            let along = (at.x - from) / (self.graph.nodes[link.target].x0 - from);

            if !(0. ..=1.).contains(&along) {
                return false;
            }

            // The curve goes across as `t` does for control points that are halfway, and up by
            // how far that is: found by halves, as there is no short way back.
            let (mut low, mut high) = (0_f32, 1_f32);

            for _ in 0..12 {
                let t = (low + high) / 2.;
                let x = 1.5 * t * (1. - t) + t * t * t;

                if x < along { low = t } else { high = t }
            }

            let up = low * low * (3. - 2. * low);
            let middle = link.y0 + (link.y1 - link.y0) * up;
            let width = link.source_width + (link.target_width - link.source_width) * up;

            (at.y - middle).abs() <= width.max(1.) / 2.
        })?;

        Some(self.names.len() + self.links[link.index].0)
    }

    fn paint(
        &self,
        bounds: Bounds<Pixels>,
        paths: &mut PathCaches,
        window: &mut Window,
        cx: &mut App,
    ) {
        let style = window.text_style();
        let ink = style.color;
        let filled = |index: usize| self.fills.get(index).copied().flatten();

        for link in &self.graph.links {
            let [source, target] = [link.source, link.target].map(|node| &self.graph.nodes[node]);
            let mut key = ShapeKey::new(());

            for part in [
                source.x1,
                target.x0,
                link.y0,
                link.y1,
                link.source_width,
                link.target_width,
            ] {
                key.f32(part);
            }

            let path = paths.slot(link.index).get(key.finish(), bounds.origin, || {
                sankey_link_path(source, target, link, 1., bounds.origin)
            });
            let color = filled(self.names.len() + self.links[link.index].0);

            if let Some(path) = path {
                // Seen through, or a node could not be told from what flows into it.
                window.paint_path(path, color.unwrap_or_else(|| ink.opacity(0.2).into()));
            }
        }

        for node in self.graph.nodes.iter().filter(|node| node.value > 0.) {
            let place = boxed(
                node.x0,
                node.y0,
                node.x1 - node.x0,
                (node.y1 - node.y0).max(1.),
            );
            let color = filled(node.index).unwrap_or_else(|| ink.into());

            window.paint_quad(fill(inside(place, bounds), color));
        }

        let size = style.font_size.to_pixels(window.rem_size());

        PlotLabel::from(self.labels.iter().map(|(place, text)| {
            Text::new(text.clone(), point(px(place.left()), px(place.top())), ink)
                .font_size(size)
                .font_weight(style.font_weight)
        }))
        .paint(&bounds, window, cx);
    }
}

pub fn sankey_chart(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let [sources, targets, values] =
        ["sources", "targets", "values"].map(|prop| numbers(&node.prop(prop, cx)));
    let links = sources.iter().zip(&targets).zip(&values).enumerate();
    let flow = Flow {
        names: strings(&node.prop("names", cx)),
        fills: fills(&node.prop("fills", cx)),
        links: links
            .filter_map(|(index, ((source, target), value))| {
                let value = value.filter(|&value| value > 0.)?;

                Some((
                    index,
                    SankeyLink::new((*source)? as usize, (*target)? as usize, value),
                ))
            })
            .collect(),
        node_width: node.prop("nodeWidth", cx).as_f64().unwrap_or(16.) as f32,
        gap: node.prop("gap", cx).as_f64().unwrap_or(8.) as f32,
        graph: SankeyGraph::default(),
        labels: Vec::new(),
    };

    figure(node, flow, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        harness::{Harness, WINDOW},
        json,
    };

    use crate::common::tests::{node, told, window};

    /// One node on the left, whose flow goes to two on the right: 3 to the first, 1 to the other.
    fn sankey(values: &Json) -> Harness {
        let props = json!({
            "events": ["hover"],
            "live": true,
            "names": ["", "", ""],
            "sources": [0, 0, 0],
            "targets": [1, 1, 2],
            "values": values,
            "fills": ["#ff0000", "#00ff00", "#0000ff", null, "#ffff00", "#00ffff"],
            "gap": 20,
            "nodeWidth": 10,
            "style": [{ "d": {
                "background": "#000000",
                "size": { "width": "100px", "height": "100px" },
            } }],
        });

        window(vec![node(2, "ui.sankey-chart", WINDOW, &props)])
    }

    #[test]
    fn a_node_is_as_high_as_what_flows_through_it_and_a_link_goes_from_one_to_another() {
        let mut window = sankey(&json!([0, 3, 1]));

        // The gap leaves 80 pixels for what is 4 in all, and the first node is in their middle.
        for (x, y, color) in [
            (5., 50., [255, 0, 0]),
            (5., 4., [0, 0, 0]),
            (95., 2., [0, 255, 0]),
            (95., 58., [0, 255, 0]),
            (95., 70., [0, 0, 0]),
            (95., 82., [0, 0, 255]),
            (95., 98., [0, 0, 255]),
            (88., 30., [255, 255, 0]),
            (88., 70., [0, 0, 0]),
            (88., 90., [0, 255, 255]),
        ] {
            assert_eq!(window.color(x, y), Some(color), "{x} {y}");
        }

        // The nodes are counted first, and then the links, the one of nothing too.
        for (x, y) in [(5., 50.), (95., 90.), (50., 40.), (88., 90.), (88., 70.)] {
            window.hover(x, y);
        }
        assert_eq!(
            told(&mut window),
            ["0", "2", "4", "5", "null"].map(|index| format!(r#"hover 2 {{"index":{index}}}"#))
        );
    }

    #[test]
    fn where_two_links_cross_the_pointer_is_on_the_one_that_is_seen() {
        let props = json!({
            "events": ["hover"],
            "live": true,
            "names": ["", "", "", ""],
            "sources": [0, 0, 1, 1],
            "targets": [2, 3, 2, 3],
            "values": [1, 1, 1, 1],
            "fills": [null, null, null, null, "#ffff00", "#00ff00", "#ff0000", "#0000ff"],
            "gap": 20,
            "nodeWidth": 10,
            "style": [{ "d": { "size": { "width": "100px", "height": "100px" } } }],
        });
        let mut window = window(vec![node(2, "ui.sankey-chart", WINDOW, &props)]);

        assert_eq!(window.color(50., 50.), Some([255, 0, 0]));
        window.hover(50., 50.);
        assert_eq!(told(&mut window), [r#"hover 2 {"index":6}"#]);
    }

    #[test]
    fn nothing_that_flows_is_nothing_that_is_drawn() {
        let mut window = sankey(&json!([0, -1, null]));

        assert_eq!(window.color(5., 50.), Some([0, 0, 0]));
        window.hover(5., 50.);
        assert_eq!(told(&mut window), [""; 0]);
    }
}
