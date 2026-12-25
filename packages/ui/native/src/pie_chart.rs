//! Slices of a pie, or of a ring.

use gpui_base::plot::{
    PathCaches,
    shape::{Arc, ArcData, Pie},
};
use react_gpui::{
    Node,
    gpui::{AnyElement, App, Background, Bounds, Pixels, Point, Size, Window, px},
};

use crate::figure::{Drawing, figure, fills, numbers};

struct Slices {
    values: Vec<Option<f64>>,
    fills: Vec<Option<Background>>,
    /// The radius of the hole: pixels, or what part of the whole radius.
    inner: Result<f32, f32>,
    gap: f32,
    size: Size<f32>,
}

impl Slices {
    fn arc(&self) -> Arc {
        let outer = self.size.width.min(self.size.height) / 2.;
        let inner = self.inner.unwrap_or_else(|part| part * outer);

        Arc::new()
            .outer_radius(outer)
            .inner_radius(inner.clamp(0., outer))
    }

    /// Where each slice starts and ends. Those of nothing, or less, are not there.
    fn slices(&self) -> Vec<ArcData<'_, Option<f64>>> {
        let outer = self.size.width.min(self.size.height) / 2.;

        Pie::new()
            .value(|value: &Option<f64>| value.map(|value| value as f32))
            .pad_angle(self.gap / outer.max(1.))
            .arcs(&self.values)
    }
}

impl Drawing for Slices {
    fn lay(&mut self, size: Size<f32>, _: &mut Window) {
        self.size = size;
    }

    fn under(&self, at: Point<f32>) -> Option<usize> {
        let (arc, bounds) = (self.arc(), Bounds::new(Point::default(), self.size.map(px)));

        self.slices()
            .iter()
            .find(|slice| arc.contains(slice, at, &bounds))
            .map(|slice| slice.index)
    }

    fn paint(
        &self,
        bounds: Bounds<Pixels>,
        paths: &mut PathCaches,
        window: &mut Window,
        _: &mut App,
    ) {
        let ink = window.text_style().color;
        let arc = self.arc();
        let mut slices = self.slices();

        if let [_, _, ..] = slices[..] {
            for slice in &mut slices {
                // gpui-base leaves no gap beside a slice of half the pie or more.
                if slice.end_angle - slice.start_angle >= std::f32::consts::PI {
                    let half = std::mem::take(&mut slice.pad_angle) / 2.;

                    slice.start_angle += half;
                    slice.end_angle -= half;
                }
            }
        }

        for slice in &slices {
            let fill = self.fills.get(slice.index).copied().flatten();

            arc.paint_cached(
                slice,
                fill.unwrap_or_else(|| ink.into()),
                &bounds,
                paths.slot(slice.index),
                window,
            );
        }
    }
}

pub fn pie_chart(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let inner = node.prop("innerRadius", cx);
    let part = inner.as_str().and_then(|text| text.strip_suffix('%'));
    let slices = Slices {
        values: numbers(&node.prop("values", cx)),
        fills: fills(&node.prop("fills", cx)),
        inner: match part.and_then(|part| part.parse::<f32>().ok()) {
            Some(part) => Err(part / 100.),
            None => Ok(inner.as_f64().unwrap_or_default() as f32),
        },
        gap: node.prop("gap", cx).as_f64().unwrap_or_default() as f32,
        size: Size::default(),
    };

    figure(node, slices, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        harness::{Harness, WINDOW},
        json,
    };

    use crate::common::tests::{node, told, window};

    /// A pie of 100 pixels: half of it red, on the right, and a quarter each of green and blue.
    fn pie(more: &Json) -> Harness {
        let mut props = json!({
            "events": ["hover"],
            "live": true,
            "values": [2, 0, 1, 1],
            "fills": ["#ff0000", "#ffffff", "#00ff00", "#0000ff"],
            "style": [{ "d": {
                "background": "#000000",
                "size": { "width": "100px", "height": "100px" },
            } }],
        });

        for (name, value) in more.as_object().unwrap() {
            props[name] = value.clone();
        }

        window(vec![node(2, "ui.pie-chart", WINDOW, &props)])
    }

    #[test]
    fn a_slice_is_its_share_of_the_pie_clockwise_from_the_top() {
        let mut window = pie(&json!({}));

        for (x, y, color) in [
            (54., 4., [255, 0, 0]),
            (54., 50., [255, 0, 0]),
            (54., 96., [255, 0, 0]),
            (46., 96., [0, 255, 0]),
            (4., 54., [0, 255, 0]),
            (4., 46., [0, 0, 255]),
            (4., 4., [0, 0, 0]),
        ] {
            assert_eq!(window.color(x, y), Some(color), "{x} {y}");
        }

        for (x, y) in [(60., 40.), (40., 60.), (40., 40.), (4., 4.)] {
            window.hover(x, y);
        }
        assert_eq!(
            told(&mut window),
            ["0", "2", "3", "null"].map(|index| format!(r#"hover 2 {{"index":{index}}}"#))
        );
    }

    #[test]
    fn a_ring_has_nothing_in_its_hole_and_a_gap_between_its_slices() {
        for hole in [json!(20), json!("40%")] {
            let mut window = pie(&json!({ "innerRadius": hole, "gap": 8 }));

            for (x, y, color) in [
                (65., 50., [0, 0, 0]),
                (73., 50., [255, 0, 0]),
                // On both sides of the half, and between the two quarters.
                (52., 10., [0, 0, 0]),
                (48., 10., [0, 0, 0]),
                (56., 10., [255, 0, 0]),
                (44., 10., [0, 0, 255]),
                (10., 48., [0, 0, 0]),
                (10., 52., [0, 0, 0]),
            ] {
                assert_eq!(window.color(x, y), Some(color), "{hole} {x} {y}");
            }

            window.hover(60., 50.);
            assert_eq!(told(&mut window), [""; 0]);
        }
    }
}
