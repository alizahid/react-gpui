//! The videos with `autoPlay="visible"` in one window: where a frame drew them, and what comes of
//! it. All of it is decided once the frame is made, and no JavaScript runs for it.

use std::{
    iter::successors,
    rc::{Rc, Weak},
};

use react_gpui::{
    Node,
    gpui::{App, Bounds, Pixels, Size, Subscription, Task, Window, WindowId},
};

use crate::{
    turn::{Seen, Turn},
    video::{Shared, Video},
};

/// Where a frame drew a video, and what it is cut off by.
struct Drawn {
    video: Weak<Video>,
    bounds: Bounds<Pixels>,
    mask: Bounds<Pixels>,
}

pub struct Stage {
    turn: Turn<Node>,
    /// Those in the frame that is being made.
    drawn: Vec<Drawn>,
    /// Those in the last one, and those that are still loaded.
    videos: Vec<Weak<Video>>,
    /// Whether the window can be seen at all.
    visible: bool,
    /// Looks again once the one with the turn has been still for long enough.
    timer: Option<Task<()>>,
    _watch: Subscription,
}

/// Begins a frame of a window. In one with no such videos it does nothing.
pub fn begin(window: &mut Window, cx: &mut App) {
    if Shared::of(cx).stages.borrow().contains_key(&id(window)) {
        window.defer(cx, decide);
    }
}

fn id(window: &Window) -> WindowId {
    window.window_handle().window_id()
}

/// Notes where a video is, as it is laid out.
pub fn note(video: &Rc<Video>, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
    let shared = Shared::of(cx);
    let mut stages = shared.stages.borrow_mut();
    let id = id(window);
    let stage = stages.entry(id).or_insert_with(|| {
        window.defer(cx, decide);

        Stage {
            turn: Turn::new(),
            drawn: Vec::new(),
            videos: Vec::new(),
            visible: window.is_visible(),
            timer: None,
            _watch: window.observe_window_visibility(move |visibility, _, cx| {
                if let Some(mut stage) = take(id, cx) {
                    stage.visible = visibility.is_visible();
                    stage.act(id, cx);
                }
            }),
        }
    });

    stage.drawn.push(Drawn {
        video: Rc::downgrade(video),
        bounds,
        mask: window.content_mask().bounds,
    });
}

/// Out of where it is kept, for what it does to ask of the others there.
fn take(id: WindowId, cx: &App) -> Option<Stage> {
    Shared::of(cx).stages.borrow_mut().remove(&id)
}

/// How much of a box is in view, of what of it can be: the smallest of these sizes.
fn share(shows: Size<Pixels>, sizes: impl Iterator<Item = Size<Pixels>>) -> f32 {
    let most = sizes
        .filter(|size| size.width > Pixels::ZERO && size.height > Pixels::ZERO)
        .reduce(|one, other| Size {
            width: one.width.min(other.width),
            height: one.height.min(other.height),
        });

    // A box without a size, which has none, is not in view.
    most.map_or(0., |most| {
        let part = |shows: Pixels, most: Pixels| (shows / most).clamp(0., 1.);

        part(shows.width, most.width) * part(shows.height, most.height)
    })
}

fn decide(window: &mut Window, cx: &mut App) {
    let id = id(window);
    let Some(mut stage) = take(id, cx) else {
        return;
    };
    let now = cx.background_executor().now();
    let view = window.viewport_size();
    let middle = Bounds {
        origin: Default::default(),
        size: view,
    }
    .center();
    let mut flat = Vec::new();
    let drawn: Vec<(Rc<Video>, Seen<Node>)> = std::mem::take(&mut stage.drawn)
        .into_iter()
        .filter_map(|drawn| {
            let video = drawn.video.upgrade()?;
            let node = video.node;
            // Here, and not as it is laid out: a list cannot be asked while it lays out its rows.
            let around = successors(node.parent(cx), |node| node.parent(cx))
                .filter_map(|node| Some(node.scrolled(cx)?.view));
            let sizes = [drawn.bounds.size, view].into_iter().chain(around);
            let shows = drawn.bounds.intersect(&drawn.mask);
            let away = drawn.bounds.center() - middle;
            let seen = Seen {
                key: node,
                share: if drawn.bounds.is_empty() || shows.is_empty() {
                    0.
                } else {
                    share(shows.size, sizes)
                },
                away: f32::from(away.x).hypot(f32::from(away.y)),
                place: drawn.bounds.origin,
            };

            if seen.share > 0. {
                return Some((video, seen));
            }

            video.missed();

            // One without a height has that of its file, which its first frame tells.
            if drawn.bounds.size.height == Pixels::ZERO
                && drawn.mask.contains(&drawn.bounds.origin)
                && !video.sized()
            {
                flat.push(video);
            }

            None
        })
        .collect();

    for (video, seen) in &drawn {
        if !stage
            .videos
            .iter()
            .any(|one| one.as_ptr() == Rc::as_ptr(video))
        {
            stage.videos.push(Rc::downgrade(video));
        }

        if video.renewed() {
            stage.turn.release(seen.key);
        }

        if let Some(play) = video.asked(seen.share) {
            stage.turn.ask(seen.key, play, now);
        }
    }

    let able: Vec<_> = (drawn.iter())
        .filter(|(video, _)| !video.failed())
        .map(|(_, seen)| *seen)
        .collect();

    stage.turn.frame(&able, now);
    stage.videos.retain(|video| {
        let Some(video) = video.upgrade().filter(|video| video.shares()) else {
            return false;
        };
        let stays = drawn.iter().any(|(one, _)| Rc::ptr_eq(one, &video));

        if !stays {
            video.unload(cx);
        }

        stays
    });

    let still = |video: &&Rc<Video>| stage.turn.of(video.node).is_none() && video.bare();

    if !Shared::of(cx).makes()
        && let Some(video) = (drawn.iter().map(|(video, _)| video))
            .chain(&flat)
            .find(still)
    {
        video.make_still(cx);
    }

    stage.act(id, cx);
}

impl Stage {
    /// Has each video do what the turn has it do, and goes back to where it is kept, if there is
    /// any need of it.
    fn act(mut self, id: WindowId, cx: &mut App) {
        let wait = self.turn.settle(cx.background_executor().now());

        self.timer = wait.map(|wait| {
            cx.spawn(async move |cx| {
                cx.background_executor().timer(wait).await;
                cx.update(|cx| {
                    if let Some(stage) = take(id, cx) {
                        stage.act(id, cx);
                    }
                });
            })
        });

        for video in self.videos.iter().filter_map(Weak::upgrade) {
            let go = self.turn.of(video.node);

            // One that rests is not to start again only for its window to be seen again.
            video.turn(go.map(|go| go && (self.visible || video.rests())), cx);
        }

        if !self.videos.is_empty() {
            Shared::of(cx).stages.borrow_mut().insert(id, self);
        }
    }
}

#[cfg(test)]
mod tests {
    use react_gpui::gpui::{px, size};

    use super::*;

    #[test]
    fn a_share_is_of_what_can_be_in_view() {
        let of = |shows: (f32, f32), sizes: &[(f32, f32)]| {
            share(
                size(px(shows.0), px(shows.1)),
                sizes
                    .iter()
                    .map(|&(width, height)| size(px(width), px(height))),
            )
        };

        assert_eq!(of((100., 50.), &[(100., 100.), (800., 600.)]), 0.5);
        // One that is taller than the window fills it, and is as much in view as it can be.
        assert_eq!(of((100., 600.), &[(100., 2000.), (800., 600.)]), 1.);
        assert_eq!(of((50., 50.), &[(100., 100.), (800., 600.)]), 0.25);
        assert_eq!(
            of(
                (50., 100.),
                &[(100., 100.), (800., 600.), (50., 0.), (50., 200.)]
            ),
            1.
        );
        assert_eq!(of((0., 0.), &[(0., 100.)]), 0.);
    }
}
