//! Lines, areas and bars, on two axes or around a middle. JavaScript has worked out what is drawn,
//! in the numbers of the data, and here is where that goes.

use std::f32::consts::{FRAC_PI_2, TAU};

use gpui_base::plot::{Grid, PathCache, PathCaches, PlotLabel, ShapeKey, label::Text};
use react_gpui::{
    Json, Node, background,
    gpui::{
        AnyElement, App, Background, Bounds, ContentMask, Corners, Hsla, LineJoin, Path,
        PathBuilder, PathStyle, Pixels, Point, SharedString, Size, StrokeOptions, Window, fill,
        point, px,
    },
};

use crate::figure::{Drawing, Written, apart, boxed, figure, inside, numbers, strings};

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Line,
    Area,
    Bar,
}

#[derive(Clone, Copy, Hash, PartialEq)]
enum Curve {
    Linear,
    Smooth,
    Step,
}

/// A line, an area, or the bars of one field.
struct Mark {
    kind: Kind,
    /// What each row has, and nothing where there is a gap.
    values: Vec<Option<f64>>,
    /// What each is on top of, in a stack.
    bases: Vec<Option<f64>>,
    /// One, or one for each row.
    fills: Vec<Option<Background>>,
    stroke: Option<Hsla>,
    stroke_width: f32,
    dash: Vec<Pixels>,
    curve: Curve,
    dots: f32,
    radius: f32,
    /// How wide a bar is at most.
    width: f32,
    /// Which of the bars beside each other it is, or is in the stack of.
    slot: usize,
}

struct Axis {
    min: f64,
    max: f64,
    ticks: Vec<f64>,
    /// What is written at each tick, or nothing for an axis that is not shown.
    text: Vec<SharedString>,
    color: Option<Hsla>,
    stroke: Option<Hsla>,
}

struct Lines {
    stroke: Option<Hsla>,
    dash: Vec<Pixels>,
    /// Those at the ticks of the axis across, and of the one up.
    x: bool,
    y: bool,
}

/// Where everything has gone.
#[derive(Default)]
struct Laid {
    /// What the data is drawn in: all but the text beside it.
    area: Bounds<f32>,
    /// The ticks that are left where some would have been over each other.
    ticks: [Vec<f64>; 2],
    labels: Vec<Label>,
}

struct Label {
    text: SharedString,
    at: Point<f32>,
    color: Option<Hsla>,
}

struct Chart {
    /// Around a middle, and not across.
    round: bool,
    /// Where each row is across, or around, in the numbers of the axis.
    rows: Vec<Option<f64>>,
    gap: f32,
    x: Axis,
    y: Axis,
    grids: Vec<Lines>,
    marks: Vec<Mark>,
    /// The row with a line through it, and its colour.
    cursor: Option<(usize, Hsla)>,
    laid: Laid,
}

fn dash(node: Node, cx: &App) -> Vec<Pixels> {
    numbers(&node.prop("dash", cx))
        .into_iter()
        .flatten()
        .map(|length| px(length as f32))
        .collect()
}

fn size_of(node: Node, prop: &str, cx: &App) -> Option<f32> {
    node.prop(prop, cx).as_f64().map(|size| size as f32)
}

impl Mark {
    fn read(node: Node, kind: Kind, cx: &App) -> Self {
        let size = |prop, default| size_of(node, prop, cx).unwrap_or(default);

        Self {
            kind,
            values: numbers(&node.prop("values", cx)),
            bases: numbers(&node.prop("bases", cx)),
            fills: match node.prop("fill", cx) {
                Json::Array(fills) => fills.iter().map(background).collect(),
                one => vec![background(&one)],
            },
            stroke: node.color("stroke", cx),
            stroke_width: size("strokeWidth", 1.),
            dash: dash(node, cx),
            curve: match node.prop("curve", cx).as_str() {
                Some("smooth") => Curve::Smooth,
                Some("step") => Curve::Step,
                _ => Curve::Linear,
            },
            dots: size("dots", 0.),
            radius: size("radius", 0.),
            width: size("width", f32::INFINITY),
            slot: size("slot", 0.) as usize,
        }
    }

    fn base(&self, row: usize) -> f64 {
        self.bases.get(row).copied().flatten().unwrap_or_default()
    }

    /// Whether it has a line of its own: an area has one only if it is given its colour.
    fn lined(&self) -> bool {
        self.kind == Kind::Line || self.kind == Kind::Area && self.stroke.is_some()
    }

    /// How wide a row with a gap on either side is: a line needs two of them, so it is a dot.
    fn lone(&self) -> f32 {
        self.dots.max(self.stroke_width * 2.)
    }

    /// How far it is drawn past where its values are.
    fn reach(&self) -> f32 {
        if self.lined() {
            self.lone() / 2.
        } else {
            self.dots / 2.
        }
    }
}

impl Axis {
    fn read(node: Node, cx: &App) -> Self {
        let end = |prop| node.prop(prop, cx).as_f64().unwrap_or_default();
        let text = strings(&node.prop("text", cx));

        Self {
            min: end("min"),
            max: end("max"),
            ticks: numbers(&node.prop("ticks", cx))
                .into_iter()
                .flatten()
                .collect(),
            // One that says nothing takes no room.
            text: if text.iter().all(|text| text.is_empty()) {
                Vec::new()
            } else {
                text
            },
            color: node.color("color", cx),
            stroke: node.color("stroke", cx),
        }
    }

    /// Where a value is on the way from one end to the other, in pixels.
    fn along(&self, value: f64, from: f32, to: f32) -> f32 {
        // ponytail: what is a thousand times as far out as the axis is long is drawn as if it were
        // no further. GPUI panics in debug over a path to a place that is no number, and takes long
        // over the dashes of a long one. Cut lines at the edge if so far a zoom has to be right.
        let part = ((value - self.min) / (self.max - self.min)).clamp(-1000., 1000.);

        // Both ends can be the same.
        if part.is_nan() {
            from
        } else {
            from + part as f32 * (to - from)
        }
    }
}

pub fn chart(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let none = || Axis {
        min: 0.,
        max: 1.,
        ticks: Vec::new(),
        text: Vec::new(),
        color: None,
        stroke: None,
    };
    let mut chart = Chart {
        round: node.flag("round", cx),
        rows: match node.prop("rows", cx) {
            Json::Array(rows) => rows.iter().map(Json::as_f64).collect(),
            // One after the other.
            _ => (0..size_of(node, "count", cx).unwrap_or_default() as usize)
                .map(|row| Some(row as f64))
                .collect(),
        },
        gap: size_of(node, "barGap", cx).unwrap_or_default(),
        x: none(),
        y: none(),
        grids: Vec::new(),
        marks: Vec::new(),
        cursor: None,
        laid: Laid::default(),
    };

    for child in node.children(cx) {
        if child.is("ui.chart-axis", cx) {
            let axis = Axis::read(child, cx);

            if child.flag("up", cx) {
                chart.y = axis;
            } else {
                chart.x = axis;
            }
        } else if child.is("ui.chart-tooltip", cx) {
            let row = child.prop("index", cx).as_f64().map(|row| row as usize);

            chart.cursor = row.zip(child.color("cursor", cx));
        } else if child.is("ui.chart-part", cx) {
            match child.prop("kind", cx).as_str() {
                Some("line") => chart.marks.push(Mark::read(child, Kind::Line, cx)),
                Some("area") => chart.marks.push(Mark::read(child, Kind::Area, cx)),
                Some("bar") => chart.marks.push(Mark::read(child, Kind::Bar, cx)),
                _ => {
                    let of = child.prop("axis", cx);

                    chart.grids.push(Lines {
                        stroke: child.color("stroke", cx),
                        dash: dash(child, cx),
                        x: matches!(of.as_str(), Some("x" | "both")),
                        y: of != "x",
                    });
                }
            }
        }
    }

    figure(node, chart, window, cx)
}

impl Chart {
    /// Which way a row is from the middle, of a chart that is round.
    fn way(&self, row: f64) -> Point<f32> {
        let angle = row as f32 / self.rows.len().max(1) as f32 * TAU - FRAC_PI_2;

        point(angle.cos(), angle.sin())
    }

    fn place(&self, row: f64, value: f64) -> Point<f32> {
        let area = self.laid.area;

        if self.round {
            let most = area.size.width / 2.;
            let far = self.y.along(value, 0., most).clamp(0., most);

            return area.center() + self.way(row).map(|part| part * far);
        }

        point(
            self.x.along(row, area.left(), area.right()),
            self.y.along(value, area.bottom(), area.top()),
        )
    }

    /// The runs of rows with nothing missing between them. Around a middle, the last row is beside
    /// the first.
    fn runs(&self, mark: &Mark) -> Vec<Vec<(f64, usize, f64)>> {
        let there = |row: usize| {
            let at = self.rows.get(row).copied().flatten()?;

            Some((at, row, mark.values.get(row).copied().flatten()?))
        };
        let count = self.rows.len();
        let gap = (0..count).find(|&row| there(row).is_none());
        let rows: Vec<_> = match gap {
            _ if !self.round => (0..count).map(there).collect(),
            Some(gap) => (gap..gap + count).map(|row| there(row % count)).collect(),
            // One that is alone is beside nothing.
            None => (0..count + usize::from(count > 1))
                .map(|row| there(row % count))
                .collect(),
        };

        rows.split(Option::is_none)
            .filter(|run| !run.is_empty())
            .map(|run| run.iter().copied().flatten().collect())
            .collect()
    }

    /// How wide a row's place is, for its bars.
    fn band(&self) -> f32 {
        self.laid.area.size.width / (self.x.max - self.x.min) as f32
    }

    fn lay_across(&mut self, size: Size<f32>, text: &Written, window: &mut Window) {
        let em = text.size;
        // What is drawn at the very edge is not cut in half.
        let edge = self.marks.iter().map(Mark::reach).fold(0., f32::max);
        let up = text.fit_all(&self.y.text, size.width / 2., window);
        let across = text.fit_all(&self.x.text, size.width, window);
        let widest = up.iter().map(|(_, width)| *width).fold(0., f32::max);
        let beside = if up.is_empty() {
            0.
        } else {
            widest + em * 0.75
        };
        let half = if up.is_empty() { 0. } else { em * 0.6 };
        let below = if across.is_empty() { half } else { em * 2. };
        let (mut left, mut right) = (beside.max(edge), edge);
        let ends: Vec<_> = self
            .x
            .ticks
            .iter()
            .zip(&across)
            .map(|(&tick, (_, width))| (self.x.along(tick, 0., size.width), width / 2.))
            .collect();
        let places: Vec<_> = ends
            .iter()
            .map(|(at, half)| boxed(at - half, 0., half * 2., em))
            .collect();

        // The first and the last label have their middle at a tick, which may be at the very end.
        // One that is long is moved in from there, or it would be all that there is room for.
        for (at, half) in ends.iter().step_by(apart(&places, em / 2.)) {
            let half = half.min(em * 2.);

            left = left.max(half - at);
            right = right.max(half - (size.width - at));
        }

        let (top, bottom) = (half.max(edge), below.max(edge));

        self.laid.area = boxed(
            left,
            top,
            (size.width - left - right).max(0.),
            (size.height - top - bottom).max(0.),
        );

        let area = self.laid.area;
        let across = self
            .x
            .ticks
            .iter()
            .zip(across)
            .map(|(&tick, (text, width))| {
                let at = self.x.along(tick, area.left(), area.right());
                let at = (at - width / 2.).min(size.width - width).max(0.);

                (boxed(at, size.height - em * 1.2, width, em), text)
            });
        let up = self.y.ticks.iter().zip(up).map(|(&tick, (text, width))| {
            let at = self.y.along(tick, area.bottom(), area.top());

            (
                boxed(beside - em * 0.75 - width, at - em / 2., width, em),
                text,
            )
        });

        self.write([across.collect(), up.collect()], em);
    }

    /// The text is right around it, and it is as big as that lets it be.
    fn lay_around(&mut self, size: Size<f32>, text: &Written, window: &mut Window) {
        let em = text.size;
        let room = em * 0.75;
        let middle = point(size.width / 2., size.height / 2.);
        let around = text.fit_all(&self.x.text, size.width / 3., window);
        let ways: Vec<_> = self.x.ticks.iter().map(|&tick| self.way(tick)).collect();
        let mut far = middle.x.min(middle.y);

        for (way, (_, width)) in ways.iter().zip(&around) {
            for (half, part, long) in [(middle.x, way.x, *width), (middle.y, way.y, em)] {
                if part.abs() > 0.01 {
                    let end = (half - long * (1. + part.abs()) / 2.) / part.abs();

                    far = far.min(end - room);
                }
            }
        }

        let far = far.max(0.);

        self.laid.area = boxed(middle.x - far, middle.y - far, far * 2., far * 2.);

        let around = ways.iter().zip(around).map(|(way, (text, width))| {
            let at = middle + way.map(|part| part * (far + room));
            let (x, y) = (width * (1. - way.x) / 2., em * (1. - way.y) / 2.);

            (boxed(at.x - x, at.y - y, width, em), text)
        });
        let up = text.fit_all(&self.y.text, far, window);
        let up = self.y.ticks.iter().zip(up).map(|(&tick, (text, width))| {
            let at = middle.y - self.y.along(tick, 0., far);

            (
                boxed(middle.x - em / 2. - width, at - em / 2., width, em),
                text,
            )
        });

        self.write([around.collect(), up.collect()], em);
    }

    /// Keeps as many of the labels of each axis as there is room for.
    fn write(&mut self, axes: [Vec<(Bounds<f32>, SharedString)>; 2], em: f32) {
        for (index, labels) in axes.into_iter().enumerate() {
            let axis = [&self.x, &self.y][index];
            let places: Vec<_> = labels.iter().map(|(place, _)| *place).collect();
            // Text beside other text needs some room, and one over another has it in its line.
            let by = apart(&places, [em / 2., em / 5.][index]);

            self.laid.ticks[index] = axis.ticks.iter().copied().step_by(by).collect();
            self.laid
                .labels
                .extend(labels.into_iter().step_by(by).map(|(place, text)| Label {
                    text,
                    at: place.origin,
                    color: axis.color,
                }));
        }
    }

    fn paint_grid(&self, lines: &Lines, bounds: Bounds<Pixels>, ink: Hsla, window: &mut Window) {
        let stroke = lines.stroke.unwrap_or(ink);
        let [across, up] = &self.laid.ticks;

        if self.round {
            let mut draw = |points: Vec<Point<f32>>| {
                let line = stroked(&[points], Curve::Linear, 1., &lines.dash, bounds.origin);

                if let Some(line) = line {
                    window.paint_path(line, stroke);
                }
            };

            if lines.y {
                for &tick in up {
                    let ring = 0..=self.rows.len();

                    draw(ring.map(|row| self.place(row as f64, tick)).collect());
                }
            }
            if lines.x {
                for row in 0..self.rows.len() {
                    let row = row as f64;

                    draw(vec![
                        self.place(row, self.y.min),
                        self.place(row, self.y.max),
                    ]);
                }
            }
            return;
        }

        let area = self.laid.area;
        let mut grid = Grid::new().stroke(stroke);

        if lines.x {
            grid = grid.x(across
                .iter()
                .map(|&row| px(self.place(row, 0.).x - area.left())));
        }
        if lines.y {
            grid = grid.y(up
                .iter()
                .map(|&value| px(self.place(0., value).y - area.top())));
        }
        if !lines.dash.is_empty() {
            grid = grid.dash_array(&lines.dash);
        }

        grid.paint(&inside(area, bounds), window);
    }

    fn paint_bars(&self, mark: &Mark, bounds: Bounds<Pixels>, ink: Hsla, window: &mut Window) {
        let bars = || self.marks.iter().filter(|mark| mark.kind == Kind::Bar);
        let slots = bars().map(|bar| bar.slot + 1).max().unwrap_or(1);
        let gaps = self.gap * (slots - 1) as f32;
        // Four fifths of the row's place is for its bars.
        let most = (self.band() * 0.8 - gaps) / slots as f32;
        let least = 1. / window.scale_factor();
        // On whole pixels of the screen, or some would be wider than others.
        let wide = |slot: usize| {
            let given = bars()
                .filter(|bar| bar.slot == slot)
                .map(|bar| bar.width)
                .fold(f32::INFINITY, f32::min);

            f32::from(window.pixel_snap(px(most.min(given)))).max(least)
        };
        let all: f32 = (0..slots).map(wide).sum::<f32>() + gaps;
        let before: f32 = (0..mark.slot).map(|slot| wide(slot) + self.gap).sum();
        let width = wide(mark.slot);

        for (row, value) in mark.values.iter().enumerate() {
            let (Some(at), Some(value)) = (self.rows.get(row).copied().flatten(), *value) else {
                continue;
            };
            let base = mark.base(row);
            let (from, to) = (self.place(at, base), self.place(at, value));
            let left = f32::from(window.pixel_snap(px(to.x - all / 2. + before)));
            let bar = boxed(left, from.y.min(to.y), width, (from.y - to.y).abs());
            let round = px(mark.radius.min(width / 2.).min(bar.size.height));
            // Only where it ends: where it starts it stands on something.
            let corners = if value < base {
                Corners {
                    bottom_left: round,
                    bottom_right: round,
                    ..Corners::default()
                }
            } else {
                Corners {
                    top_left: round,
                    top_right: round,
                    ..Corners::default()
                }
            };
            let color = mark.fills.get(row).or(mark.fills.first());
            let color = color.copied().flatten();

            window.paint_quad(
                fill(inside(bar, bounds), color.unwrap_or_else(|| ink.into()))
                    .corner_radii(corners),
            );
        }
    }

    fn paint_line(
        &self,
        mark: &Mark,
        [filled, line]: [&mut PathCache; 2],
        bounds: Bounds<Pixels>,
        ink: Hsla,
        window: &mut Window,
    ) {
        let runs = self.runs(mark);
        let points = |value: &dyn Fn(usize, f64) -> f64| -> Vec<Vec<Point<f32>>> {
            runs.iter()
                .map(|run| {
                    let run = run.iter();

                    thin(
                        run.map(|&(at, row, top)| self.place(at, value(row, top)))
                            .collect(),
                    )
                })
                .collect()
        };
        let tops = points(&|_, top| top);
        let curve = if self.round {
            Curve::Linear
        } else {
            mark.curve
        };
        let filling = mark.fills.first().copied().flatten();
        let filling = filling.unwrap_or_else(|| ink.into());

        if mark.kind == Kind::Area {
            let bases = points(&|row, _| mark.base(row));
            let key = key(tops.iter().chain(&bases), curve);
            let path = filled.get(key, bounds.origin, || {
                area(&tops, &bases, curve, bounds.origin)
            });

            if let Some(path) = path {
                cut(self.laid.area, bounds, window, |window| {
                    window.paint_path(path, filling);
                });
            }
        }

        let stroke = mark.stroke.unwrap_or(ink);
        let path = mark.lined().then(|| {
            let mut lengths = vec![mark.stroke_width];

            lengths.extend(mark.dash.iter().map(|&length| f32::from(length)));

            let bits: Vec<_> = lengths.into_iter().map(f32::to_bits).collect();

            line.get(key(&tops, (curve, bits)), bounds.origin, || {
                stroked(&tops, curve, mark.stroke_width, &mark.dash, bounds.origin)
            })
        });
        let color = if mark.lined() { stroke.into() } else { filling };

        if let Some(path) = path.flatten() {
            // A line that goes along the edge is not cut in half there.
            let around = self.laid.area.dilate(mark.stroke_width / 2.);

            cut(around, bounds, window, |window| {
                window.paint_path(path, stroke);
            });
        }

        for run in &tops {
            let size = if run.len() == 1 {
                mark.lone()
            } else {
                mark.dots
            };
            let seen = self.laid.area.dilate(0.5);

            for at in run.iter().filter(|at| size > 0. && seen.contains(at)) {
                let dot = boxed(at.x - size / 2., at.y - size / 2., size, size);

                window.paint_quad(fill(inside(dot, bounds), color).corner_radii(px(size / 2.)));
            }
        }
    }
}

impl Drawing for Chart {
    fn lay(&mut self, size: Size<f32>, window: &mut Window) {
        let text = Written::new(window);

        if self.round {
            self.lay_around(size, &text, window);
        } else {
            self.lay_across(size, &text, window);
        }
    }

    fn under(&self, at: Point<f32>) -> Option<usize> {
        let area = self.laid.area;

        if self.round {
            let from = at - area.center();
            let turn = (from.y.atan2(from.x) + FRAC_PI_2) / TAU;

            return (!self.rows.is_empty() && from.x.hypot(from.y) <= area.size.width / 2.).then(
                || {
                    (turn * self.rows.len() as f32)
                        .round()
                        .rem_euclid(self.rows.len() as f32) as usize
                },
            );
        }

        if !area.contains(&at) {
            return None;
        }

        let away = |row: f64| (self.place(row, 0.).x - at.x).abs();

        self.rows
            .iter()
            .enumerate()
            .filter_map(|(row, &there)| Some((row, away(there?))))
            .min_by(|one, other| one.1.total_cmp(&other.1))
            .map(|(row, _)| row)
    }

    fn spot(&self, index: usize, at: Point<f32>) -> Point<f32> {
        match self.rows.get(index).copied().flatten() {
            Some(row) if !self.round => point(self.place(row, 0.).x, at.y),
            _ => at,
        }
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
        let area = self.laid.area;

        for lines in &self.grids {
            self.paint_grid(lines, bounds, ink, window);
        }

        if let Some((row, color)) = self.cursor
            && let Some(row) = self.rows.get(row).copied().flatten()
        {
            if self.round {
                let spoke = vec![self.place(row, self.y.min), self.place(row, self.y.max)];

                if let Some(spoke) = stroked(&[spoke], Curve::Linear, 1., &[], bounds.origin) {
                    window.paint_path(spoke, color);
                }
            } else {
                Grid::new()
                    .x([px(self.place(row, 0.).x - area.left())])
                    .stroke(color)
                    .paint(&inside(area, bounds), window);
            }
        }

        for (index, mark) in self.marks.iter().enumerate() {
            if mark.kind == Kind::Bar {
                cut(area, bounds, window, |window| {
                    self.paint_bars(mark, bounds, ink, window);
                });
            } else {
                let (filled, line) = paths.slot_pair(index);

                self.paint_line(mark, [filled, line], bounds, ink, window);
            }
        }

        if !self.round {
            let line = |color: Hsla| Grid::new().stroke(color);

            if let Some(stroke) = self.x.stroke {
                // At nothing, which is not the bottom where there is less than that.
                let nothing = 0_f64.max(self.y.min).min(self.y.max);

                line(stroke)
                    .y([px(self.place(0., nothing).y - area.top())])
                    .paint(&inside(area, bounds), window);
            }
            if let Some(stroke) = self.y.stroke {
                line(stroke)
                    .x([px(0.)])
                    .paint(&inside(area, bounds), window);
            }
        }

        let size = style.font_size.to_pixels(window.rem_size());

        PlotLabel::from(self.laid.labels.iter().map(|label| {
            Text::new(
                label.text.clone(),
                label.at.map(px),
                label.color.unwrap_or(ink),
            )
            .font_size(size)
            .font_weight(style.font_weight)
        }))
        .paint(&bounds, window, cx);
    }
}

/// Paints what is in a part of the chart, and nothing past it.
fn cut(
    part: Bounds<f32>,
    bounds: Bounds<Pixels>,
    window: &mut Window,
    paint: impl FnOnce(&mut Window),
) {
    let mask = ContentMask {
        bounds: inside(part, bounds),
    };

    window.with_content_mask(Some(mask), paint);
}

/// Of the points that share a pixel across, the first, the lowest, the highest and the last, which
/// make the line that all of them do. Thousands of others would only take time.
fn thin(points: Vec<Point<f32>>) -> Vec<Point<f32>> {
    points
        .chunk_by(|one, next| one.x.floor() == next.x.floor())
        .flat_map(|column| {
            let by = |one: &usize, other: &usize| column[*one].y.total_cmp(&column[*other].y);
            let ends = [
                Some(0),
                (0..column.len()).min_by(by),
                (0..column.len()).max_by(by),
                Some(column.len() - 1),
            ];
            let mut kept: Vec<_> = ends.into_iter().flatten().collect();

            kept.sort_unstable();
            kept.dedup();
            kept.into_iter().map(|index| column[index])
        })
        .collect()
}

fn key<'a>(
    lines: impl IntoIterator<Item = &'a Vec<Point<f32>>>,
    extra: impl std::hash::Hash,
) -> u64 {
    let mut key = ShapeKey::new(extra);

    for line in lines {
        key.f32(line.len() as f32);
        for at in line {
            key.f32(at.x).f32(at.y);
        }
    }

    key.finish()
}

/// Goes from each point to the next.
fn trace(path: &mut PathBuilder, points: &[Point<f32>], curve: Curve, origin: Point<Pixels>) {
    let to = |x: f32, y: f32| point(px(x), px(y)) + origin;
    // How steep it is at a point, so that it goes no higher and no lower than the points do:
    // d3's `curveMonotoneX`.
    let steep = |at: usize| {
        let slope = |from: usize| {
            let (one, next) = (points[from], points[from + 1]);

            (next.x - one.x, (next.y - one.y) / (next.x - one.x))
        };
        let slope = match at {
            0 => slope(0).1,
            at if at + 1 == points.len() => slope(at - 1).1,
            at => {
                let ((before, one), (after, next)) = (slope(at - 1), slope(at));
                let mean = (one * after + next * before) / (before + after);

                if one * next > 0. {
                    one.signum() * (one.abs().min(next.abs()) * 2.).min(mean.abs())
                } else {
                    0.
                }
            }
        };

        if slope.is_finite() { slope } else { 0. }
    };

    for (at, two) in points.windows(2).enumerate() {
        let [from, next] = [two[0], two[1]];

        match curve {
            Curve::Linear => path.line_to(to(next.x, next.y)),
            Curve::Step => {
                // Back along the bottom of an area, the same steps the other way round.
                if next.x < from.x {
                    path.line_to(to(from.x, next.y));
                } else {
                    path.line_to(to(next.x, from.y));
                }
                path.line_to(to(next.x, next.y));
            }
            Curve::Smooth => {
                let third = (next.x - from.x) / 3.;

                path.cubic_bezier_to(
                    to(next.x, next.y),
                    to(from.x + third, from.y + third * steep(at)),
                    to(next.x - third, next.y - third * steep(at + 1)),
                );
            }
        }
    }
}

fn stroked(
    lines: &[Vec<Point<f32>>],
    curve: Curve,
    width: f32,
    dash: &[Pixels],
    origin: Point<Pixels>,
) -> Option<Path> {
    let mut path = PathBuilder::stroke(px(width)).with_style(PathStyle::Stroke(StrokeOptions {
        line_width: width,
        // The point of a sharp corner would be past what the value is.
        line_join: LineJoin::Round,
        ..StrokeOptions::default()
    }));

    if !dash.is_empty() {
        path = path.dash_array(dash);
    }
    for line in lines.iter().filter(|line| line.len() > 1) {
        path.move_to(line[0].map(px) + origin);
        trace(&mut path, line, curve, origin);
    }

    path.build().ok()
}

/// What is between two lines.
fn area(
    tops: &[Vec<Point<f32>>],
    bases: &[Vec<Point<f32>>],
    curve: Curve,
    origin: Point<Pixels>,
) -> Option<Path> {
    let mut path = PathBuilder::fill();

    for (top, base) in tops.iter().zip(bases).filter(|(top, _)| top.len() > 1) {
        let back: Vec<_> = base.iter().rev().copied().collect();

        path.move_to(top[0].map(px) + origin);
        trace(&mut path, top, curve, origin);
        path.line_to(back[0].map(px) + origin);
        trace(&mut path, &back, curve, origin);
        path.close();
    }

    path.build().ok()
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        gpui::{Modifiers, MouseExitEvent, point, px},
        harness::{Harness, WINDOW, spoken},
        json,
    };

    use super::*;
    use crate::common::tests::{node, told, window};

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);
    const NONE: Option<[u8; 3]> = Some([0, 0, 0]);

    /// A chart of this many rows, 100 pixels wide and high from the corner, from 0 to 10 up.
    fn chart(count: usize, more: &Json, parts: &[(&str, Json)]) -> Vec<Json> {
        let half = if parts.iter().any(|(_, part)| part["kind"] == "bar") {
            0.5
        } else {
            0.
        };
        let mut props = json!({
            "count": count,
            "events": ["hover"],
            "live": true,
            "style": [{ "d": {
                "background": "#000000",
                "size": { "width": "100px", "height": "100px" },
            } }],
        });

        for (name, value) in more.as_object().unwrap() {
            props[name] = value.clone();
        }

        let axes = [
            json!({ "min": -half, "max": count as f64 - 1. + half, "ticks": [], "text": [] }),
            json!({ "up": true, "min": 0, "max": 10, "ticks": [0, 5, 10], "text": [] }),
        ];
        let mut nodes = node(2, "ui.chart", WINDOW, &props);

        for (id, axis) in axes.iter().enumerate() {
            nodes.extend(node(3 + id as u32, "ui.chart-axis", 2, axis));
        }
        for (id, (kind, part)) in parts.iter().enumerate() {
            nodes.extend(node(5 + id as u32, kind, 2, part));
        }
        nodes
    }

    fn drawn(count: usize, more: &Json, parts: &[Json]) -> Harness {
        let parts: Vec<_> = parts
            .iter()
            .map(|part| ("ui.chart-part", part.clone()))
            .collect();

        window(vec![chart(count, more, &parts)])
    }

    #[test]
    fn a_bar_is_from_nothing_to_its_value_and_a_stack_is_one_on_the_other() {
        let mut window = drawn(
            2,
            &json!({}),
            &[
                json!({ "kind": "bar", "values": [4, 5], "fill": "#ff0000" }),
                json!({ "kind": "bar", "values": [6, null], "bases": [4, 5], "fill": "#0000ff" }),
            ],
        );

        // Each row has 50 pixels, and its bars 40 of them, 10 of which are 1 of the axis.
        for (x, y, color) in [
            (25., 98., RED),
            (25., 62., RED),
            (25., 58., BLUE),
            (25., 42., BLUE),
            (25., 38., NONE),
            (7., 98., RED),
            (3., 98., NONE),
            (43., 98., RED),
            (47., 98., NONE),
            (75., 52., RED),
            (75., 48., NONE),
        ] {
            assert_eq!(window.color(x, y), color, "{x} {y}");
        }
    }

    #[test]
    fn bars_side_by_side_share_the_place_of_a_row_and_are_no_wider_than_they_may() {
        let bars = |width: Json| {
            [
                json!({ "kind": "bar", "values": [10], "fill": "#ff0000", "width": width }),
                json!({ "kind": "bar", "values": [10], "fill": ["#0000ff"], "slot": 1 }),
            ]
        };
        let mut window = drawn(1, &json!({ "barGap": 4 }), &bars(Json::Null));

        for (x, color) in [
            (8., NONE),
            (12., RED),
            (46., RED),
            (50., NONE),
            (54., BLUE),
            (88., BLUE),
            (92., NONE),
        ] {
            assert_eq!(window.color(x, 50.), color, "{x}");
        }

        let mut window = drawn(1, &json!({}), &bars(json!(10)));

        for (x, color) in [
            (22., NONE),
            (27., RED),
            (37., BLUE),
            (73., BLUE),
            (77., NONE),
        ] {
            assert_eq!(window.color(x, 50.), color, "{x}");
        }
    }

    #[test]
    fn a_line_goes_from_row_to_row_and_one_beside_gaps_is_a_dot() {
        let mut window = drawn(
            5,
            &json!({}),
            &[json!({
                "kind": "line",
                "values": [2, 2, null, 8, null],
                "stroke": "#ff0000",
                "strokeWidth": 4,
            })],
        );

        // There are 4 pixels on each side for what is at the edge, and so 92 for the rows.
        for (x, y, color) in [
            (12., 77.6, RED),
            (12., 73.6, NONE),
            (12., 81.6, NONE),
            (35., 77.6, NONE),
            (35., 50., NONE),
            (73., 22.4, RED),
            (70., 22.4, RED),
            (67., 22.4, NONE),
        ] {
            assert_eq!(window.color(x, y), color, "{x} {y}");
        }
    }

    #[test]
    fn a_smooth_line_is_no_higher_than_its_rows_and_a_step_goes_along_and_then_up() {
        let line = |curve: &str| {
            json!({
                "kind": "line",
                "values": [5, 5, 9, 9],
                "stroke": "#ff0000",
                "strokeWidth": 4,
                "curve": curve,
            })
        };
        let mut window = drawn(4, &json!({}), &[line("smooth")]);

        // Something that went through the rows with no thought would be lower than 5 before the
        // second row, and higher than 9 after the third.
        for (x, y) in [
            (20., 50.),
            (30., 50.),
            (50., 31.6),
            (70., 13.2),
            (80., 13.2),
        ] {
            assert_eq!(window.color(x, y), RED, "{x} {y}");
        }

        let mut window = drawn(4, &json!({}), &[line("step")]);

        for (x, y) in [(58., 50.), (65.3, 30.), (80., 13.2)] {
            assert_eq!(window.color(x, y), RED, "{x} {y}");
        }
    }

    #[test]
    fn an_area_is_filled_down_to_what_it_is_on_and_has_a_line_if_that_has_a_colour() {
        let area = |stroke: Json| {
            json!({
                "kind": "area",
                "values": [8, 8],
                "bases": [2, 2],
                "fill": "#0000ff",
                "stroke": stroke,
                "strokeWidth": 4,
            })
        };
        let mut window = drawn(2, &json!({}), &[area(Json::Null)]);

        for (y, color) in [(16., NONE), (21., BLUE), (78., BLUE), (84., NONE)] {
            assert_eq!(window.color(50., y), color, "{y}");
        }

        let mut window = drawn(2, &json!({}), &[area(json!("#ff0000"))]);

        assert_eq!(window.color(50., 22.4), RED);
        assert_eq!(window.color(50., 70.), BLUE);
    }

    #[test]
    fn what_is_past_the_end_of_an_axis_is_not_drawn_past_it() {
        let mut nodes = chart(
            1,
            &json!({}),
            &[(
                "ui.chart-part",
                json!({ "kind": "bar", "values": [20], "fill": "#ff0000" }),
            )],
        );

        nodes.push(json!(["props", 2, { "count": 1, "style": [{ "d": {
            "background": "#000000",
            "padding": { "top": "50px" },
            "size": { "width": "100px", "height": "100px" },
        } }] }]));

        let mut window = window(vec![nodes]);

        assert_eq!(window.color(50., 52.), RED);
        assert_eq!(window.color(50., 48.), NONE);
    }

    #[test]
    fn a_value_far_past_the_end_of_an_axis_is_straight_up_from_the_one_before() {
        let mut window = drawn(
            3,
            &json!({}),
            &[json!({
                "kind": "line",
                "values": [5, 5, 1e300],
                "stroke": "#ff0000",
                "strokeWidth": 4,
            })],
        );

        for (x, y, color) in [
            (30., 50., RED),
            (50., 20., RED),
            (55., 20., NONE),
            (70., 50., NONE),
        ] {
            assert_eq!(window.color(x, y), color, "{x} {y}");
        }
    }

    #[test]
    fn a_grid_has_a_line_at_each_tick_a_pixel_wide() {
        let grid = json!({ "kind": "grid", "stroke": "#ff0000" });
        let mut window = drawn(2, &json!({}), &[grid]);

        assert_eq!(window.color(30., 50.), RED);
        assert_eq!(window.color(30., 48.), NONE);
        assert_eq!(window.color(30., 52.), NONE);

        // Only the ticks that have room for their text have one, which are two of these.
        window.commit(json!([["props", 4, {
            "up": true, "min": 0, "max": 10, "ticks": [0, 0.5, 9.5, 10], "text": ["0", "", "", "9"],
        }]]));

        let lines = (0..100).filter(|&y| window.color(60., y as f32) == RED);

        assert_eq!(lines.count(), 2);
    }

    #[test]
    fn text_has_room_beside_the_data_and_none_is_over_another() {
        let bar = json!({ "kind": "bar", "values": [10], "fill": "#ff0000", "width": 1000 });
        let mut window = drawn(1, &json!({}), &[bar]);

        assert_eq!(window.color(12., 97.), RED);

        window.commit(json!([
            ["props", 3, { "min": -0.5, "max": 0.5, "ticks": [0], "text": ["Jan"] }],
            ["props", 4, { "up": true, "min": 0, "max": 10, "ticks": [10], "text": ["1000"] }],
        ]));
        assert_eq!(window.color(12., 50.), NONE);
        assert_eq!(window.color(70., 97.), NONE);
        assert_eq!(window.color(70., 50.), RED);

        let row = |every: f32| -> Vec<_> {
            (0..10)
                .map(|at| boxed(at as f32 * every, 0., 20., 10.))
                .collect()
        };

        assert_eq!(apart(&row(30.), 5.), 1);
        assert_eq!(apart(&row(22.), 5.), 2);
        assert_eq!(apart(&row(5.), 5.), 5);
        assert_eq!(apart(&row(0.), 5.), 10);
        assert_eq!(apart(&[], 5.), 1);

        let (text, width) =
            window.update(|window, _| Written { size: 10. }.fit(&"Jan".into(), -1., window));

        assert_eq!((text.as_str(), width), ("", 0.));
    }

    #[test]
    fn the_row_that_the_pointer_is_nearest_to_is_told_once_and_so_is_that_it_left() {
        let mut window = drawn(
            3,
            &json!({}),
            &[json!({ "kind": "line", "values": [1, 2, 3] })],
        );

        for x in [10., 20., 60., 70.] {
            window.hover(x, 50.);
        }
        assert_eq!(
            told(&mut window),
            [r#"hover 2 {"index":0}"#, r#"hover 2 {"index":1}"#]
        );

        window.hover(200., 50.);
        assert_eq!(told(&mut window), [r#"hover 2 {"index":null}"#]);

        // Out of the window there is no move to go by.
        window.hover(90., 50.);
        window.heard();
        window.input(MouseExitEvent {
            position: point(px(-1.), px(50.)),
            pressed_button: None,
            modifiers: Modifiers::default(),
        });
        window.wait(20);
        assert_eq!(told(&mut window), [r#"hover 2 {"index":null}"#]);
        window.hover(91., 50.);
        assert_eq!(told(&mut window), [r#"hover 2 {"index":2}"#]);
    }

    #[test]
    fn a_tooltip_is_beside_its_row_and_on_the_other_side_where_there_is_no_room() {
        let tooltip = |index: usize| {
            json!({ "index": index, "cursor": "#0000ff", "style": [{ "d": {
                "background": "#ff0000",
                "size": { "width": "30px", "height": "30px" },
            } }] })
        };
        let right = json!({ "style": [{ "d": {
            "background": "#000000",
            "margin": { "left": "200px" },
            "size": { "width": "100px", "height": "100px" },
        } }], "count": 3, "live": true });
        let mut nodes = chart(3, &json!({}), &[("ui.chart-tooltip", tooltip(1))]);

        nodes.push(json!(["props", 2, right]));

        let mut window = window(vec![nodes]);

        window.hover(245., 50.);
        assert_eq!(window.color(250., 90.), BLUE);
        assert_eq!(window.color(254., 50.), NONE);
        assert_eq!(window.color(262., 50.), RED);
        assert_eq!(window.color(286., 38.), RED);
        assert_eq!(window.color(292., 50.), NONE);

        window.commit(json!([["props", 5, tooltip(2)]]));
        assert_eq!(window.color(262., 40.), RED);
        assert_eq!(window.color(294., 50.), NONE);

        // JavaScript may not have heard yet that the pointer left, or may be told nothing.
        window.hover(262., 150.);
        assert_eq!(window.color(262., 90.), NONE);
    }

    #[test]
    fn around_a_middle_the_first_row_is_up_and_the_last_is_beside_it() {
        let mut window = drawn(
            4,
            &json!({ "round": true }),
            &[json!({ "kind": "area", "values": [10, 10, null, 10], "fill": "#ff0000" })],
        );

        // It goes from the left, by the top, to the right, with nothing below.
        for (x, y, color) in [
            (50., 5., RED),
            (30., 35., RED),
            (70., 35., RED),
            (50., 60., NONE),
            (10., 10., NONE),
        ] {
            assert_eq!(window.color(x, y), color, "{x} {y}");
        }

        for (x, y) in [(50., 20.), (80., 50.), (50., 80.), (20., 50.), (2., 2.)] {
            window.hover(x, y);
        }
        assert_eq!(
            told(&mut window),
            ["0", "1", "2", "3", "null"].map(|index| format!(r#"hover 2 {{"index":{index}}}"#))
        );

        // The only one there is has nothing to go on to, and is a dot.
        let mut window = drawn(
            1,
            &json!({ "round": true }),
            &[json!({ "kind": "line", "values": [5], "stroke": "#ff0000", "strokeWidth": 4 })],
        );

        assert_eq!(window.color(50., 28.), RED);
        assert_eq!(window.color(50., 38.), NONE);
    }

    #[test]
    fn a_screen_reader_is_told_what_each_row_has() {
        let said = json!({
            "aria-label": "Visits",
            "focusable": true,
            "said": ["Jan: visits 1", "Feb: visits 2"],
        });
        let read = spoken(&[crate::module], chart(2, &said, &[]).into(), 2);
        let read = read["nodes"].to_string();

        for wanted in ["Figure", "Visits", "Jan: visits 1", "Feb: visits 2"] {
            assert!(read.contains(wanted), "{wanted} {read}");
        }
    }
}
