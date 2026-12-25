//! Boxes on a grid that are moved and resized by the pointer and the keyboard. gpui-base's
//! `GridLayoutState` works out where they all go. Its `GridLayout` is not used: that one draws the
//! handles itself, and has one hold on the keyboard for all of its boxes.

use std::{cell::RefCell, rc::Rc, time::Duration};

use gpui_base::{GridArea, GridLayoutState, Transition, transition};
use react_gpui::{
    Json, Node,
    gpui::{
        AnyElement, App, AppContext, Axis, Bounds, Context, CursorStyle, Div, Entity,
        InteractiveElement, IntoElement, Modifiers, MouseButton, MouseMoveEvent, MouseUpEvent,
        ParentElement, Pixels, Point, Role, Size, Stateful, StatefulInteractiveElement, Styled,
        Window, canvas, div, prelude::FluentBuilder, px, relative, size,
    },
    json,
};

use crate::common::{self, around};

/// What a grid keeps from frame to frame.
#[derive(Clone)]
struct Grid {
    /// It has the rules, and is asked what comes of a move. Where the boxes are is JavaScript's.
    rules: Entity<GridLayoutState>,
    now: Rc<RefCell<Now>>,
}

#[derive(Default)]
struct Now {
    /// The props the rules and the areas are from.
    given: [Json; 4],
    /// Where each box is, as the rules have the app's settle.
    areas: Vec<GridArea>,
    columns: usize,
    row: Pixels,
    gap: Size<Pixels>,
    bounds: Bounds<Pixels>,
    held: Option<Held>,
}

/// The box the pointer has hold of.
struct Held {
    item: Node,
    /// Where it was then.
    area: GridArea,
    resizes: bool,
    /// Where on the grid it was pressed, which may be scrolled since.
    from: Point<Pixels>,
    /// How far the pointer has gone, once that is as far as GPUI has it go for a drag.
    by: Option<Point<Pixels>>,
    /// Where all of them would be if it was let go.
    areas: Vec<GridArea>,
}

/// Where a box is drawn: along the grid as parts of it, so that it is right at any width.
#[derive(Clone, Copy)]
struct Frame {
    left: f32,
    width: f32,
    top: Pixels,
    height: Pixels,
}

fn area(area: &Json) -> Option<GridArea> {
    let count = |name: &str| area[name].as_u64().map(|count| count as usize);
    let mut read = GridArea::new(area["id"].as_str()?.to_owned())
        .col(count("col").unwrap_or(0))
        .row(count("row").unwrap_or(0))
        .col_span(count("colSpan").unwrap_or(1))
        .row_span(count("rowSpan").unwrap_or(1))
        .min_span(
            count("minColSpan").unwrap_or(1),
            count("minRowSpan").unwrap_or(1),
        )
        .locked(area["locked"] == true);

    read.max_col_span = count("maxColSpan");
    read.max_row_span = count("maxRowSpan");
    Some(read)
}

/// What the app is told, which is where they are. The rest of an area is as the app has it.
fn told(areas: &[GridArea]) -> Json {
    areas
        .iter()
        .map(|area| {
            json!({
                "id": area.id.as_ref(),
                "col": area.col,
                "row": area.row,
                "colSpan": area.col_span,
                "rowSpan": area.row_span,
            })
        })
        .collect()
}

/// The grid a part of one is right inside of.
fn grid_of(node: Node, cx: &App) -> Option<Node> {
    (node.parent(cx)).filter(|grid| grid.is("ui.grid-layout", cx))
}

fn kept(node: Node, cx: &mut App) -> Grid {
    node.keep(cx, |cx| Grid {
        rules: cx.new(|cx| GridLayoutState::new(cx)),
        now: Rc::default(),
    })
}

/// Whether a part of this kind is in a box, and not in another grid in it.
fn has(node: Node, kind: &str, cx: &App) -> bool {
    (node.children(cx).into_iter())
        .any(|child| child.is(kind, cx) || !child.is("ui.grid-layout", cx) && has(child, kind, cx))
}

impl Now {
    /// From one column to the next, and from one row to the next.
    fn step(&self) -> Point<Pixels> {
        Point::new(
            (self.bounds.size.width + self.gap.width) / self.columns as f32,
            self.row + self.gap.height,
        )
    }

    fn area(&self, item: Node, cx: &App) -> Option<&GridArea> {
        // What is held is drawn where it would go.
        let areas = match &self.held {
            Some(held) if held.by.is_some() => &held.areas,
            _ => &self.areas,
        };
        let id = item.prop("id", cx);

        areas.iter().find(|area| id == area.id.as_ref())
    }

    fn frame(&self, area: &GridArea) -> Frame {
        let columns = self.columns as f32;
        let row = self.row + self.gap.height;

        Frame {
            left: area.col as f32 / columns,
            width: area.col_span as f32 / columns,
            top: row * area.row as f32,
            height: row * area.row_span as f32 - self.gap.height,
        }
    }

    /// Where the box that is held is, by how far the pointer has gone. It stays on the grid, and in
    /// its limits.
    fn following(&self, held: &Held) -> Option<Frame> {
        let (by, step, mut frame) = (held.by?, self.step(), self.frame(&held.area));
        let across = by.x / (step.x * self.columns as f32);

        if held.resizes {
            let area = &held.area;
            let most = (self.columns - area.col).min(area.max_col_span.unwrap_or(usize::MAX));
            let [least, most] =
                [area.min_col_span.min(most), most].map(|span| span as f32 / self.columns as f32);
            let [short, tall] = [Some(area.min_row_span), area.max_row_span]
                .map(|span| span.map(|span| step.y * span as f32 - self.gap.height));

            frame.width = (frame.width + across).min(most).max(least);
            frame.height = (frame.height + by.y).min(tall.unwrap_or(Pixels::MAX));
            frame.height = frame.height.max(short.unwrap_or_default());
        } else {
            frame.left = (frame.left + across).min(1. - frame.width).max(0.);
            frame.top = (frame.top + by.y).max(px(0.));
        }

        Some(frame)
    }
}

impl Grid {
    /// Has it be as its props say.
    fn read(&self, node: Node, window: &Window, cx: &mut App) {
        let given =
            ["areas", "cols", "compaction", "preventCollision"].map(|name| node.prop(name, cx));
        let gap = node.styled(div(), window, cx).style().gap.clone();
        let [across, down] = [gap.width, gap.height].map(|gap| {
            // A share has nothing to be a share of, and is none.
            gap.map_or(px(0.), |gap| {
                gap.to_pixels(px(0.).into(), window.rem_size())
            })
        });

        {
            let now = &mut *self.now.borrow_mut();

            now.gap = size(across, down);
            now.row = px(node.prop("rowHeight", cx).as_f64().unwrap_or(40.) as f32);

            if now.given == given {
                return;
            }

            let areas = given[0].as_array().into_iter().flatten();
            let compaction = match given[2].as_str() {
                Some("horizontal") => Some(Axis::Horizontal),
                Some("none") => None,
                _ => Some(Axis::Vertical),
            };

            now.columns = given[1].as_u64().unwrap_or(12).max(1) as usize;
            now.areas = self.rules.update(cx, |rules, cx| {
                *rules = GridLayoutState::new(cx)
                    .cols(now.columns)
                    .compaction(compaction)
                    .prevent_collision(given[3] == true)
                    .default_areas(areas.filter_map(area));
                rules.areas().to_vec()
            });
            now.given = given;
        }

        // One that is held was held where it is not any more.
        self.drop(cx);
    }

    /// Where all of them go for one to be moved to a column and a row, or to be so many of them
    /// long. Nothing if another is in the way and is not to be pushed.
    fn settled(
        &self,
        area: &GridArea,
        resizes: bool,
        to: (usize, usize),
        cx: &mut App,
    ) -> Option<Vec<GridArea>> {
        let start = self.now.borrow().areas.clone();
        let go = |rules: &mut GridLayoutState, cx: &mut Context<GridLayoutState>| {
            if resizes {
                rules.resize_item(&area.id, to.0, to.1, cx)
            } else {
                rules.move_item(&area.id, to.0, to.1, cx)
            }
        };

        self.rules.update(cx, |rules, cx| {
            let prevents = rules.is_collision_prevented();
            let mut areas = Some(start.clone());

            if go(rules, cx) {
                areas = Some(rules.areas().to_vec());
            } else if prevents {
                // It says that nothing changed, for one that is there already too. Nothing would
                // for that one with nobody in the way.
                rules.set_prevent_collision(false, cx);

                if go(rules, cx) {
                    areas = None;
                }

                rules.set_prevent_collision(true, cx);
            }

            rules.set_areas(start, cx);
            areas
        })
    }

    /// Moves or resizes a box by a key. Whether that did anything.
    fn step(
        &self,
        grid: Node,
        item: Node,
        resizes: bool,
        by: (isize, isize),
        cx: &mut App,
    ) -> bool {
        let area = {
            let now = self.now.borrow();

            now.area(item, cx).filter(|_| now.held.is_none()).cloned()
        };
        let areas = area.and_then(|area| {
            let (across, down) = if resizes {
                (area.col_span, area.row_span)
            } else {
                (area.col, area.row)
            };
            let to = (
                across.checked_add_signed(by.0)?,
                down.checked_add_signed(by.1)?,
            );

            self.settled(&area, resizes, to, cx)
        });

        areas.is_some_and(|areas| self.tell(grid, &areas, cx))
    }

    /// Tells the app where the boxes are to be, if that is not where they are.
    fn tell(&self, grid: Node, areas: &[GridArea], cx: &mut App) -> bool {
        let changed = self.now.borrow().areas != areas;

        if changed {
            grid.send("change", json!({ "areas": told(areas) }), cx);
        }

        changed
    }

    fn hold(&self, item: Node, resizes: bool, at: Point<Pixels>, cx: &App) {
        let now = &mut *self.now.borrow_mut();

        now.held = now.area(item, cx).cloned().map(|area| Held {
            item,
            area,
            resizes,
            from: at - now.bounds.origin,
            by: None,
            areas: now.areas.clone(),
        });
    }

    fn drag(&self, to: Point<Pixels>, window: &mut Window, cx: &mut App) {
        let (area, resizes, cell) = {
            let now = &mut *self.now.borrow_mut();
            let (step, columns) = (now.step(), now.columns);
            let Some(held) = &mut now.held else {
                return;
            };
            let by = to - now.bounds.origin - held.from;

            // On macOS GPUI tells of a pointer that is held still over and over.
            if held.by == Some(by) || held.by.is_none() && by.magnitude() <= 2. {
                return;
            }
            if held.by.replace(by).is_none() {
                held.item.send("drag", json!({ "dragging": true }), cx);
            }

            // A row can be 0 pixels tall, and is not to be the last there can be a number for.
            let nearest = |length: Pixels, step: Pixels| {
                if step > px(0.) {
                    (length / step).round().max(0.) as usize
                } else {
                    0
                }
            };
            let area = held.area.clone();
            let cell = if held.resizes {
                (
                    nearest(step.x * area.col_span as f32 + by.x, step.x).max(1),
                    nearest(step.y * area.row_span as f32 + by.y, step.y).max(1),
                )
            } else {
                (
                    nearest(step.x * area.col as f32 + by.x, step.x).min(columns - area.col_span),
                    nearest(step.y * area.row as f32 + by.y, step.y),
                )
            };

            (area, held.resizes, cell)
        };

        // Where another is in the way it would go where it last could.
        if let Some(areas) = self.settled(&area, resizes, cell, cx)
            && let Some(held) = &mut self.now.borrow_mut().held
        {
            held.areas = areas;
        }

        window.refresh();
    }

    /// Lets go of a box and leaves it where it was. Whether it had been moved.
    fn drop(&self, cx: &mut App) -> Option<Held> {
        let held = self.now.borrow_mut().held.take()?;

        held.by?;
        held.item.send("drag", json!({ "dragging": false }), cx);
        Some(held)
    }

    /// Whether there was a box, and it had been moved.
    fn let_go(&self, grid: Node, cx: &mut App) -> bool {
        let held = self.drop(cx);

        if let Some(held) = &held {
            self.tell(grid, &held.areas, cx);
        }

        held.is_some()
    }

    /// The box that is moved.
    fn moving(&self) -> Option<Node> {
        let now = self.now.borrow();

        (now.held.as_ref()).and_then(|held| held.by.map(|_| held.item))
    }
}

/// Whether a box can be moved and resized.
fn free(grid: Node, item: Node, area: &GridArea, cx: &App) -> bool {
    !area.locked && !grid.flag("locked", cx) && !item.flag("disabled", cx)
}

pub fn grid(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let grid = kept(node, cx);

    grid.read(node, window, cx);

    let mut children = node.children(cx);
    let moving = grid.moving();
    let there = moving.is_none_or(|item| {
        let area = grid.now.borrow().area(item, cx).cloned();

        children.contains(&item) && area.is_some_and(|area| free(node, item, &area, cx))
    });

    if !there {
        grid.drop(cx);
    }

    // The one that is moved goes over the others, and what shows where it would be under them.
    // Tab and a screen reader go from one to the next as they are read, wherever they were put.
    children.sort_by_cached_key(|&child| {
        let now = grid.now.borrow();
        let place = now.area(child, cx).map(|area| (area.row, area.col));

        (moving == Some(child), place)
    });

    let (height, gap) = {
        let now = grid.now.borrow();
        let areas = match &now.held {
            Some(held) => &held.areas,
            None => &now.areas,
        };
        let rows = areas.iter().map(|area| area.row + area.row_span).max();
        let height = now.step().y * rows.unwrap_or(0) as f32 - now.gap.height;

        (height.max(px(0.)), now.gap.width)
    };
    let children: Vec<_> = (children.into_iter())
        .filter_map(|child| child.draw(window, cx))
        .collect();
    let copied = node.copied(cx);
    let inside = div()
        .relative()
        .flex_none()
        .h(height)
        // As wide as the grid and one gap more, so that each column is the same part of it. A box
        // has that gap as its padding.
        .child(
            div()
                .absolute()
                .top_0()
                .left_0()
                .bottom_0()
                .right(-gap)
                .children(children),
        )
        .when(!copied, |inside| inside.child(follow(node, grid)));
    let layout = div()
        .id(node.id())
        .flex()
        .flex_col()
        .role(Role::Group)
        .child(inside);

    node.view(layout, window, cx)
}

/// Hears the pointer wherever it is in the window, or out of it, while it has hold of a box.
fn follow(node: Node, grid: Grid) -> impl IntoElement {
    canvas(
        |_, _, _| (),
        move |bounds, (), window, _| {
            let up = grid.clone();
            let resizes = {
                let mut now = grid.now.borrow_mut();

                now.bounds = bounds;
                now.held.as_ref().is_some_and(|held| held.resizes)
            };

            if resizes {
                window.set_window_cursor_style(CursorStyle::ResizeUpLeftDownRight);
            }

            window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                if phase.capture() && event.dragging() {
                    grid.drag(event.position, window, cx);
                } else if phase.capture() {
                    // Let go while the grid was not drawn, to hear of it.
                    grid.let_go(node, cx);
                }
            });
            window.on_mouse_event(move |event: &MouseUpEvent, phase, _, cx| {
                if phase.capture() && event.button == MouseButton::Left && up.let_go(node, cx) {
                    // It was dragged, which is no click on it, or on the handle in it.
                    cx.stop_propagation();
                }
            });
        },
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
}

/// What is at a place on the grid, with the gap that is after it.
fn at(frame: Frame, gap: Pixels) -> Div {
    div()
        .absolute()
        .left(relative(frame.left))
        .w(relative(frame.width))
        .top(frame.top)
        .h(frame.height)
        .pr(gap)
        .flex()
        .flex_col()
}

/// It has the keyboard, by which it is moved. With gpui-base the grid has it, and Tab goes from box
/// to box without ever coming to what is in them.
pub fn item(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let Some(layout) = grid_of(node, cx) else {
        return div().into_any_element();
    };
    let grid = kept(layout, cx);
    let moving = grid.moving() == Some(node);
    let copied = node.copied(cx);
    let Some((area, mut frame, gap)) = ({
        let now = grid.now.borrow();
        let area = now.area(node, cx).cloned();
        let held = now.held.as_ref().filter(|_| moving);
        let following = held.and_then(|held| now.following(held));

        area.map(|area| {
            let frame = following.unwrap_or_else(|| now.frame(&area));

            (area, frame, now.gap.width)
        })
    }) else {
        return div().into_any_element();
    };

    if !copied {
        // It is where the pointer is, and goes from there to its place once it is let go.
        let long = layout.prop("transition", cx).as_u64().filter(|_| !moving);
        let policy = Transition::new(Duration::from_millis(long.unwrap_or(0)));
        let mut go = |name, to| transition((node.id(), name), to, policy.clone(), window, cx);

        frame.left = go("left", frame.left);
        frame.width = go("width", frame.width);

        let mut go = |name, to| transition((node.id(), name), to, policy.clone(), window, cx);

        frame.top = go("top", frame.top);
        frame.height = go("height", frame.height);
    }

    let focus = node.focus(None, window, cx);
    let free = free(layout, node, &area, cx);
    let item = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_auto()
        .min_h_0()
        .role(Role::Group)
        .when(free || focus.is_focused(window), |item| {
            item.track_focus(&focus)
        })
        .when(free && !copied, |item| {
            let (grid, focus) = (grid.clone(), focus.clone());

            item.on_mouse_down(MouseButton::Left, move |event, window, cx| {
                // A handle in it has been pressed, and has said so by now.
                let held = (grid.now.borrow().held.as_ref()).is_some_and(|held| held.item == node);

                if !held {
                    // A field in it took the keyboard by the press, or a button has it.
                    if window.default_prevented()
                        || node.pressed_inside(cx)
                        || has(node, "ui.grid-drag-handle", cx)
                    {
                        return;
                    }

                    grid.hold(node, false, event.position, cx);
                }

                window.focus(&focus, cx);
                // What the grid is in would move the window by it, or be dragged.
                cx.stop_propagation();
            })
        })
        .children(node.contents(window, cx));

    at(frame, gap)
        // What it goes over is not under the pointer.
        .when(moving, InteractiveElement::block_mouse_except_scroll)
        .when(free && !copied, |around| {
            // Not on the box, whose `onKeyDown` would not hear of a key that is taken here.
            around.on_key_down(move |event, window, cx| {
                let key = &event.keystroke;
                let resizes = key.modifiers.shift;
                let others = Modifiers {
                    shift: false,
                    ..key.modifiers
                };
                let by = match key.key.as_str() {
                    "left" => (-1, 0),
                    "right" => (1, 0),
                    "up" => (0, -1),
                    "down" => (0, 1),
                    "escape" => (0, 0),
                    _ => return,
                };

                // The key is for what has the keyboard, which may be a field in the box.
                if others.modified() || !focus.is_focused(window) {
                    return;
                }

                let taken = if by == (0, 0) {
                    window.refresh();
                    grid.drop(cx).is_some()
                } else {
                    (!resizes || has(node, "ui.grid-resize-handle", cx))
                        && grid.step(layout, node, resizes, by, cx)
                };

                if taken {
                    cx.stop_propagation();
                }
            })
        })
        .child(node.view(item, window, cx))
        .into_any_element()
}

/// Where the box that is moved would go. There is none while none is.
pub fn placeholder(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let there = grid_of(node, cx).and_then(|layout| {
        let grid = kept(layout, cx);
        let moving = grid.moving()?;
        let now = grid.now.borrow();

        Some(at(now.frame(now.area(moving, cx)?), now.gap.width))
    });
    let Some(there) = there else {
        return div().into_any_element();
    };
    let placeholder = div()
        .id(node.id())
        .flex()
        .flex_col()
        .flex_auto()
        .min_h_0()
        .children(node.contents(window, cx));

    there
        .child(node.view(placeholder, window, cx))
        .into_any_element()
}

/// A part of a box that it is held by. One in no box is a view.
fn handle(node: Node, resizes: bool, handle: Stateful<Div>, cx: &mut App) -> Stateful<Div> {
    let held = around(node, "ui.grid-item", cx).and_then(|item| Some((item, grid_of(item, cx)?)));
    let Some((item, layout)) = held else {
        return handle;
    };
    let grid = kept(layout, cx);
    let area = grid.now.borrow().area(item, cx).cloned();

    if node.copied(cx) || !area.is_some_and(|area| free(layout, item, &area, cx)) {
        return handle;
    }

    handle
        .when(resizes, |handle| {
            handle.cursor(CursorStyle::ResizeUpLeftDownRight)
        })
        .on_mouse_down(MouseButton::Left, move |event, window, cx| {
            // Not for a press on a button in it.
            if !window.default_prevented() && !node.pressed_inside(cx) {
                grid.hold(item, resizes, event.position, cx);
            }
        })
}

pub fn drag_handle(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let view = div()
        .id(node.id())
        .flex()
        .flex_col()
        .children(node.contents(window, cx));

    node.view(handle(node, false, common::kept(view), cx), window, cx)
}

/// In the corner it moves, unless its style puts it somewhere else.
pub fn resize_handle(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let view = div()
        .id(node.id())
        .flex()
        .flex_col()
        .absolute()
        .right_0()
        .bottom_0()
        .children(node.contents(window, cx));

    node.view(handle(node, true, common::kept(view), cx), window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::harness::{Harness, WINDOW, spoken};

    use super::*;
    use crate::{
        common::tests::{node, told as heard},
        slider::tests::{BLUE, GREEN, RED, down, drag, up},
    };

    fn color(color: &str) -> Json {
        json!([{ "d": { "background": color } }])
    }

    /// Three columns of 100 and rows of 40, with a red box over the first two columns, a green one
    /// in the third, and a blue one under the red one. What shows where a box goes is grey. The
    /// boxes are 11, 12 and 13, and the grid stores what it tells of.
    fn window(props: &Json) -> Harness {
        let area = |id: &str, col: u32, row: u32, wide: u32| json!({ "id": id, "col": col, "row": row, "colSpan": wide });
        let mut grid = json!({
            "areas": [area("a", 0, 0, 2), area("b", 2, 0, 1), area("c", 0, 1, 2)],
            "cols": 3,
            "events": ["change", "keyDown", "mouseDown"],
            "rowHeight": 40,
        });

        (grid.as_object_mut().unwrap()).extend(props.as_object().unwrap().clone());

        let item = |id: &str, background: &str| json!({ "id": id, "events": ["drag", "focus"], "style": color(background) });
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.activate();
        window.run(&format!(
            "globalThis.__dispatch = (kind, payload) => {{
                 if (kind !== 'event') return;
                 for (const event of [JSON.parse(payload)].flat()) {{
                     heard.push(event);
                     if (event.type === 'change') {{
                         __host('commit', JSON.stringify([['props', 2, {{ ...{grid}, areas: event.sent.areas }}]]));
                     }}
                 }}
             }}; ''"
        ));
        window.commit(
            [
                node(2, "ui.grid-layout", WINDOW, &grid),
                node(11, "ui.grid-item", 2, &item("a", "#ff0000")),
                node(12, "ui.grid-item", 2, &item("b", "#00ff00")),
                node(13, "ui.grid-item", 2, &item("c", "#0000ff")),
                node(
                    19,
                    "ui.grid-placeholder",
                    2,
                    &json!({ "style": color("#808080") }),
                ),
            ]
            .concat()
            .into(),
        );
        window.draw();
        window
    }

    /// What is in the middle of each place, by rows, with a letter for each box.
    fn boxes(window: &mut Harness) -> [String; 4] {
        [20., 60., 100., 140.].map(|y| {
            [50., 150., 250.]
                .map(|x| match window.color(x, y) {
                    RED => 'a',
                    GREEN => 'b',
                    BLUE => 'c',
                    Some([128, 128, 128]) => '.',
                    _ => ' ',
                })
                .into_iter()
                .collect()
        })
    }

    const THERE: [&str; 4] = ["aab", "cc ", "   ", "   "];
    const FAR: Option<[u8; 3]> = Some([128, 128, 128]);

    /// Where each box is for each change it was told of: `a 0,1 2x1`.
    fn changes(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .filter(|event| event["type"] == "change")
            .map(|event| {
                let areas = event["sent"]["areas"].as_array().unwrap().iter();

                areas
                    .map(|area| {
                        format!(
                            "{} {},{} {}x{}",
                            area["id"].as_str().unwrap(),
                            area["col"],
                            area["row"],
                            area["colSpan"],
                            area["rowSpan"]
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .collect()
    }

    #[test]
    fn a_box_follows_the_pointer_and_the_others_make_room() {
        let mut window = window(&json!({}));

        assert_eq!(boxes(&mut window), THERE);
        down(&mut window, 50., 20.);
        // Not far enough to be a drag.
        drag(&mut window, 51., 20.);
        assert_eq!(heard(&mut window), ["focus 11"]);
        drag(&mut window, 80., 45.);
        assert_eq!(heard(&mut window), [r#"drag 11 {"dragging":true}"#]);
        // It is where the pointer has it, and under it is where it would go.
        assert_eq!(boxes(&mut window), ["ccb", "aa ", "   ", "   "]);
        assert_eq!(
            [10., 40., 220., 240.].map(|x| window.color(x, 60.)),
            [FAR, RED, RED, Some([255, 255, 255])]
        );
        // Out of the grid. It stays on it, and the app is told once it is let go.
        drag(&mut window, 900., 45.);
        assert_eq!(boxes(&mut window), ["ccb", " aa", "   ", "   "]);
        up(&mut window, 900., 45.);
        assert_eq!(changes(&mut window), ["a 1,1 2x1, b 2,0 1x1, c 0,0 2x1"]);
        assert_eq!(boxes(&mut window), ["ccb", " aa", "   ", "   "]);
    }

    #[test]
    fn boxes_are_as_far_from_each_other_as_the_gap() {
        let mut window = window(&json!({
            "areas": [
                { "id": "a", "col": 0, "row": 0 },
                { "id": "b", "col": 1, "row": 0, "rowSpan": 2 },
            ],
            "cols": 2,
            "style": [{ "d": { "gap": { "width": "20px", "height": "10px" } } }],
        }));

        assert_eq!(
            [138., 142., 158., 162., 298.].map(|x| window.color(x, 20.)),
            [
                RED,
                Some([255, 255, 255]),
                Some([255, 255, 255]),
                GREEN,
                GREEN
            ]
        );
        assert_eq!(
            [45., 88., 92.].map(|y| window.color(200., y)),
            [GREEN, GREEN, Some([255, 255, 255])]
        );
    }

    #[test]
    fn escape_puts_a_box_back_and_so_does_an_app_that_changes_the_areas() {
        let mut window = window(&json!({}));

        down(&mut window, 50., 20.);
        drag(&mut window, 50., 65.);
        window.key("escape");
        assert_eq!(boxes(&mut window), THERE);
        assert_eq!(
            heard(&mut window),
            [
                "focus 11",
                r#"drag 11 {"dragging":true}"#,
                r#"drag 11 {"dragging":false}"#,
            ]
        );
        drag(&mut window, 50., 100.);
        up(&mut window, 50., 100.);
        assert_eq!(boxes(&mut window), THERE);
        // One that is not dragged leaves it to what is around the grid.
        window.key("escape");
        assert_eq!(heard(&mut window), ["keyDown 2"]);

        down(&mut window, 50., 20.);
        drag(&mut window, 50., 65.);
        window.commit(json!([["props", 2, {
            "areas": [{ "id": "a", "col": 1, "row": 0 }],
            "cols": 3,
            "events": ["change"],
        }]]));
        up(&mut window, 50., 65.);
        assert_eq!(changes(&mut window), [""; 0]);
        assert_eq!(boxes(&mut window), [" a ", "   ", "   ", "   "]);
    }

    /// A handle in the corner of the red box, which has a size it stays between.
    fn resized() -> Harness {
        let mut window = window(&json!({
            "areas": [
                {
                    "id": "a",
                    "col": 0,
                    "row": 0,
                    "colSpan": 2,
                    "rowSpan": 2,
                    "minRowSpan": 2,
                    "maxRowSpan": 3,
                },
                { "id": "b", "col": 2, "row": 0 },
                { "id": "c", "col": 0, "row": 2, "colSpan": 2 },
            ],
        }));

        window.commit(
            node(
                21,
                "ui.grid-resize-handle",
                11,
                &json!({ "style": [{ "d": { "size": { "width": "10px", "height": "10px" } } }] }),
            )
            .into(),
        );
        window
    }

    #[test]
    fn a_box_is_resized_by_its_corner_and_stays_in_its_limits() {
        let mut window = resized();

        assert_eq!(boxes(&mut window), ["aab", "aa ", "cc ", "   "]);
        down(&mut window, 195., 75.);
        drag(&mut window, 95., 0.);
        assert_eq!(boxes(&mut window), ["a b", "a  ", "cc ", "   "]);
        drag(&mut window, 900., 900.);
        assert_eq!(boxes(&mut window), ["aaa", "aaa", "aaa", "ccb"]);
        up(&mut window, 900., 900.);
        assert_eq!(changes(&mut window), ["a 0,0 3x3, b 2,3 1x1, c 0,3 2x1"]);
    }

    #[test]
    fn the_keyboard_moves_and_resizes_the_box_that_has_it() {
        let mut window = resized();

        window.key("tab");
        heard(&mut window);
        window.key("right");
        assert_eq!(changes(&mut window), ["a 1,0 2x2, b 2,2 1x1, c 0,2 2x1"]);
        // It is at the end of the grid, and then at the top.
        for key in ["right", "up", "a", "alt-left"] {
            window.key(key);
            assert_eq!(heard(&mut window), ["keyDown 2"], "{key}");
        }

        window.key("shift-down");
        assert_eq!(changes(&mut window), ["a 1,0 2x3, b 2,3 1x1, c 0,3 2x1"]);
        window.key("shift-left");
        assert_eq!(changes(&mut window), ["a 1,0 1x3, b 2,0 1x1, c 0,3 2x1"]);
        // There is nothing in this one to resize it by.
        window.key("tab");
        heard(&mut window);
        window.key("shift-down");
        assert_eq!(heard(&mut window), ["keyDown 2"]);
    }

    #[test]
    fn what_is_in_a_box_keeps_its_presses_and_its_keys() {
        let mut window = window(&json!({}));
        let sized =
            json!({ "style": [{ "d": { "size": { "width": "50px", "height": "20px" } } }] });

        window.commit(
            [
                node(21, "ui.button", 11, &sized),
                node(22, "ui.grid-drag-handle", 13, &sized),
            ]
            .concat()
            .into(),
        );
        down(&mut window, 25., 10.);
        drag(&mut window, 25., 60.);
        up(&mut window, 25., 60.);
        window.key("right");
        assert_eq!(boxes(&mut window), THERE);
        // One with a handle is only dragged by that, and has the keyboard by any press.
        heard(&mut window);
        down(&mut window, 150., 60.);
        drag(&mut window, 150., 20.);
        up(&mut window, 150., 20.);
        assert_eq!(boxes(&mut window), THERE);
        assert_eq!(heard(&mut window), ["mouseDown 2", "focus 13"]);
        down(&mut window, 25., 50.);
        drag(&mut window, 25., 5.);
        up(&mut window, 25., 5.);
        assert_eq!(changes(&mut window), ["a 0,1 2x1, b 2,0 1x1, c 0,0 2x1"]);
    }

    #[test]
    fn a_box_that_was_dragged_is_not_clicked() {
        let mut window = window(&json!({}));
        let clicked = |window: &mut Harness| {
            let heard = heard(window);

            heard.iter().filter(|event| **event == "click 11").count()
        };

        window.commit(json!([["props", 11, {
            "id": "a",
            "events": ["click"],
            "style": color("#ff0000"),
        }]]));
        window.press(50., 20., MouseButton::Left);
        assert_eq!(clicked(&mut window), 1);
        down(&mut window, 50., 20.);
        drag(&mut window, 60., 25.);
        up(&mut window, 60., 25.);
        assert_eq!(clicked(&mut window), 0);
        window.press(50., 20., MouseButton::Left);
        assert_eq!(clicked(&mut window), 1);
    }

    #[test]
    fn tab_goes_from_box_to_box_as_they_are_read() {
        let mut window = window(&json!({}));

        // The blue one goes over the red one, and is still after the others in the app.
        window.call("focus", json!({ "id": 13, "focus": true }));
        window.key("up");
        assert_eq!(boxes(&mut window), ["ccb", "aa ", "   ", "   "]);
        heard(&mut window);
        window.key("tab");
        window.key("tab");
        assert_eq!(
            heard(&mut window),
            ["keyDown 2", "focus 12", "keyDown 2", "focus 11"]
        );
    }

    #[test]
    fn a_box_is_moved_on_a_grid_whose_rows_have_no_height() {
        let mut window = window(&json!({ "rowHeight": 0, "compaction": "none" }));
        let title = json!({ "style": [{ "d": {
            "flex_shrink": 0.0,
            "size": { "width": "50px", "height": "20px" },
        } }] });

        window.commit(node(21, "ui.grid-drag-handle", 11, &title).into());
        down(&mut window, 25., 10.);
        drag(&mut window, 125., 60.);
        up(&mut window, 125., 60.);
        assert_eq!(changes(&mut window), ["a 1,0 2x1, b 2,1 1x1, c 0,1 2x1"]);
    }

    #[test]
    fn a_box_is_a_group_to_a_screen_reader() {
        let nodes = [
            node(
                2,
                "ui.grid-layout",
                WINDOW,
                &json!({ "areas": [{ "id": "a" }] }),
            ),
            node(
                3,
                "ui.grid-item",
                2,
                &json!({ "id": "a", "aria-label": "Orders" }),
            ),
        ];
        let read = spoken(&[crate::module], nodes.concat().into(), 3);
        let focus = read["gpui_focus"].as_str().unwrap();
        let aria = &read["nodes"][focus]["aria"];

        assert_eq!(aria["role"], "Group", "{aria}");
        assert_eq!(aria["label"], "Orders", "{aria}");
    }

    #[test]
    fn what_is_locked_stays_where_it_is() {
        let mut one = window(&json!({ "locked": true }));

        down(&mut one, 50., 20.);
        drag(&mut one, 50., 65.);
        up(&mut one, 50., 65.);
        one.key("tab");
        one.key("right");
        assert_eq!(boxes(&mut one), THERE);
        assert_eq!(changes(&mut one), [""; 0]);

        // The others go around one that is.
        let mut two = window(&json!({
            "areas": [
                { "id": "a", "col": 0, "row": 0, "colSpan": 2, "locked": true },
                { "id": "b", "col": 2, "row": 0 },
            ],
        }));

        down(&mut two, 250., 20.);
        drag(&mut two, 50., 20.);
        assert_eq!(boxes(&mut two), ["ba ", ".  ", "   ", "   "]);
        up(&mut two, 50., 20.);
        assert_eq!(changes(&mut two), ["a 0,0 2x1, b 0,1 1x1"]);
    }

    #[test]
    fn a_box_goes_only_where_there_is_room_if_it_is_not_to_push() {
        let mut window = window(&json!({ "preventCollision": true, "compaction": "none" }));

        down(&mut window, 50., 20.);
        drag(&mut window, 50., 100.);
        // Over the blue one. It would go where it last could.
        drag(&mut window, 50., 60.);
        up(&mut window, 50., 60.);
        assert_eq!(changes(&mut window), ["a 0,2 2x1, b 2,0 1x1, c 0,1 2x1"]);
        // And back is where it was.
        down(&mut window, 50., 100.);
        drag(&mut window, 50., 20.);
        drag(&mut window, 50., 100.);
        up(&mut window, 50., 100.);
        window.key("up");
        assert_eq!(changes(&mut window), [""; 0]);
    }

    #[test]
    fn boxes_take_a_while_to_go_to_their_places() {
        let mut window = window(&json!({ "transition": 200 }));

        window.key("tab");
        window.key("down");
        window.wait(20);
        assert_eq!(boxes(&mut window), THERE);
        window.wait(300);
        assert_eq!(boxes(&mut window), ["ccb", "aa ", "   ", "   "]);
    }
}
