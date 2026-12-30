//! One `<Video>`: what its props and its ref ask, what its player does, and what the app is told.

use std::{
    cell::RefCell,
    collections::HashMap,
    path::{Path, PathBuf},
    rc::{Rc, Weak},
    sync::Arc,
    time::{Duration, Instant},
};

use image::{Frame, RgbaImage};
use react_gpui::{
    Draw, Json, Module, Node, Reply, Root,
    gpui::{
        AnyElement, App, Bounds, DevicePixels, EntityId, Global, ObjectFit, Pixels, RenderImage,
        Size, Window, WindowId, size,
    },
    json,
};

use crate::{
    Failure,
    element::{self, Picture},
    player::{Loaded, Player},
    stage::{self, Stage},
    turn::ENOUGH,
};

/// How often a video that plays is looked at.
const TICK: Duration = Duration::from_millis(50);
/// The same for one that loads, or is to show another frame.
const SOON: Duration = Duration::from_millis(10);
/// How often the app is told where it is.
const PROGRESS: Duration = Duration::from_millis(250);
/// How long it waits before that is called buffering. A file on disk takes a moment too.
const PATIENCE: Duration = Duration::from_millis(250);
/// How long a frame is waited for. There is none where a video has only sound. A video that takes
/// longer to load for its first frame does not hold up the others.
const FRAME: Duration = Duration::from_secs(3);
/// How much memory the first frames of videos without a `poster` are kept in, in bytes: a dozen
/// that fill a phone's width in a feed on a sharp screen, and more of smaller ones.
const STILLS: usize = 64 << 20;

/// What the videos of an app share. A reload makes another.
pub struct Shared {
    root: PathBuf,
    /// Those with `autoPlay="visible"`, by the window they are in.
    pub stages: RefCell<HashMap<WindowId, Stage>>,
    /// The first frame of videos without a `poster`, by `src`, the last to be used at the end.
    stills: RefCell<Vec<(String, Picture)>>,
    /// The one that is loaded only for that, and that the next one waits for.
    making: RefCell<Weak<Video>>,
}

struct Held(Rc<Shared>);

impl Global for Held {}

impl Shared {
    pub fn of(cx: &App) -> Rc<Self> {
        cx.global::<Held>().0.clone()
    }

    /// Whether some video is being loaded for its first frame.
    pub fn makes(&self) -> bool {
        let making = self.making.borrow().upgrade();

        making.is_some_and(|video| video.state.borrow().still.is_some())
    }

    fn still(&self, src: &str) -> Option<Picture> {
        let mut stills = self.stills.borrow_mut();
        let index = stills.iter().position(|(other, _)| other == src)?;
        let still = stills.remove(index);
        let picture = still.1.clone();

        stills.push(still);
        Some(picture)
    }

    fn keep(&self, src: &str, picture: &Picture) {
        let bytes = |(_, picture): &(String, Picture)| {
            let size = picture.image.size(0);

            size.width.0 as usize * size.height.0 as usize * 4
        };
        let mut stills = self.stills.borrow_mut();

        stills.retain(|(other, _)| other != src);
        stills.push((src.to_owned(), picture.clone()));

        while stills.iter().map(bytes).sum::<usize>() > STILLS {
            stills.remove(0);
        }
    }
}

pub struct Videos(PathBuf);

impl Videos {
    pub fn new(root: &Path) -> Self {
        Self(root.to_owned())
    }
}

impl Module for Videos {
    fn name(&self) -> &'static str {
        "video"
    }

    fn start(&mut self, cx: &mut App) {
        cx.set_global(Held(Rc::new(Shared {
            root: self.0.clone(),
            stages: RefCell::default(),
            stills: RefCell::default(),
            making: RefCell::default(),
        })));
    }

    fn elements(&self) -> &'static [(&'static str, Draw)] {
        &[("video", draw)]
    }

    fn root(&self) -> Option<Root> {
        Some(|root, window, cx| {
            stage::begin(window, cx);
            root
        })
    }

    /// What a ref's methods ask. One whose video has gone does nothing.
    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        if let Some(node) = Node::find(&payload["id"], cx) {
            let video = Video::of(node, cx);

            match method {
                "play" => video.ask(true, cx),
                "pause" => video.ask(false, cx),
                "seekTo" => video.seek(payload["position"].as_f64().unwrap_or_default(), cx),
                // Its JavaScript half has whether it is muted, and is told as by an event.
                "setMuted" => {
                    node.send("mutedChange", json!({ "muted": payload["muted"] }), cx);
                }
                _ => {}
            }
        }

        reply.send(cx, Ok(Json::Null));
    }
}

#[derive(Clone, Copy, Default, PartialEq)]
enum AutoPlay {
    #[default]
    Never,
    Always,
    Visible,
}

/// Where it was last laid out, and how the video fills that.
struct Laid {
    view: EntityId,
    size: Size<Pixels>,
    scale: f32,
    fit: ObjectFit,
}

#[derive(Default)]
struct State {
    /// Nothing until the props have been read.
    src: Option<String>,
    auto: AutoPlay,
    rate: f32,
    laid: Option<Laid>,
    player: Option<Player>,
    /// Whether the player has loaded.
    ready: bool,
    /// Whether the app has been told that this `src` has loaded.
    told: bool,
    /// Not to be tried again unless it is asked to play.
    failed: bool,
    /// How big the video is, once that is known.
    size: Option<Size<DevicePixels>>,
    /// The last frame there was of it.
    picture: Option<Picture>,
    /// Whether it has nothing to show, and nothing on its way.
    bare: bool,
    /// Whether it is loaded only for its first frame, and since when.
    still: Option<Instant>,
    /// Whether it has been, and is not to be again.
    tried: bool,
    /// Whether it is to play.
    wants: bool,
    /// Whether it is not to be loaded until it is asked for: it was `"visible"`, and is no longer.
    rests: bool,
    /// What the ref of a `"visible"` one asked, for the next frame to give it the turn.
    asked: Option<bool>,
    /// Whether it was out of view since.
    late: bool,
    /// Whether it has another `src`, for which what was asked before is over.
    renewed: bool,
    /// Whether it plays by its turn.
    go: bool,
    /// Where it is to go once it has loaded, if not to its `startAt`.
    at: Option<f64>,
    /// Whether it is still on its way there, and what it shows until then is not to be seen.
    entering: bool,
    /// Whether the app asked for the seek that is under way, and is told once it is done.
    sought: bool,
    ended: bool,
    /// Since when there is to be a frame that has not come.
    waiting: Option<Instant>,
    /// Whether the frame it shows is to be made again, for another size.
    stale: bool,
    /// Since when it is to play and does not.
    stalled: Option<Instant>,
    /// What the app was told last.
    playing: bool,
    buffering: bool,
    progress: Option<Instant>,
    /// Whether a task looks at it, and whether the window's next frame does.
    looked: bool,
    followed: bool,
}

pub struct Video {
    pub node: Node,
    state: RefCell<State>,
}

/// Whether a place is the end, to within what a seek is rounded by.
fn is_end(at: f64, duration: f64) -> bool {
    duration > 0. && at > duration - 0.01
}

impl State {
    /// Has the system load it.
    fn open(&mut self, node: Node, cx: &mut App) {
        let src = self.src.clone().unwrap_or_default();

        self.failed = false;
        self.ready = false;
        self.entering = false;

        match Player::open(&Shared::of(cx).root, &src) {
            Ok(player) => {
                self.player = Some(player);
                self.set(node, cx);
            }
            Err(failure) => self.fail(failure, node, cx),
        }
    }

    fn fail(&mut self, failure: Failure, node: Node, cx: &mut App) {
        self.stop(node, cx);
        self.player = None;
        self.ready = false;
        self.failed = true;
        self.still = None;
        failure.send(node, cx);
        self.redraw(cx);
    }

    /// Gives the player what may change while it plays.
    fn set(&mut self, node: Node, cx: &App) {
        let number = |name: &str| node.prop(name, cx).as_f64().unwrap_or(1.) as f32;
        // What a browser allows. At zero it would be paused, which only `pause()` is for.
        self.rate = number("playbackRate").clamp(0.0625, 16.);

        if let Some(player) = &self.player {
            player.set(
                number("volume").clamp(0., 1.),
                node.flag("muted", cx),
                node.flag("loop", cx),
            );
        }
    }

    fn redraw(&self, cx: &mut App) {
        if let Some(laid) = &self.laid {
            cx.notify(laid.view);
        }
    }

    fn start(&mut self, node: Node, cx: &mut App) {
        self.wants = true;
        self.rests = false;

        if self.player.is_none() {
            self.open(node, cx);
        } else if let Some(player) = self.player.as_mut().filter(|_| self.ready) {
            if std::mem::take(&mut self.ended) || is_end(player.position(), player.duration()) {
                player.seek(0.);
            }

            player.play(self.rate);
        }

        self.tell(node, cx);
        self.redraw(cx);
    }

    fn stop(&mut self, node: Node, cx: &mut App) {
        self.wants = false;

        if let Some(player) = self.player.as_ref().filter(|_| self.ready) {
            player.pause();
        }

        self.tell(node, cx);
    }

    /// Lets go of the player. What it showed stays, and it goes on from there.
    fn unload(&mut self, node: Node, cx: &mut App) {
        self.stop(node, cx);
        self.go = false;
        self.still = None;
        self.waiting = None;

        if let Some(player) = self.player.take()
            && std::mem::take(&mut self.ready)
        {
            let at = player.position();
            let ended = std::mem::take(&mut self.ended) || is_end(at, player.duration());

            self.at = Some(if ended { 0. } else { at });
        }
    }

    /// Tells the app what has changed since it was last told.
    fn tell(&mut self, node: Node, cx: &mut App) {
        let now = cx.background_executor().now();
        let plays = match self.player.as_ref().filter(|_| self.ready) {
            Some(player) => player.plays(),
            None if self.wants => None,
            None => Some(false),
        };

        if plays == Some(true) && !self.playing {
            self.playing = true;
            self.progress = Some(now);
            node.send("playingChange", json!({ "playing": true }), cx);
        } else if plays == Some(false) && self.playing {
            self.playing = false;
            self.report(node, cx);
            node.send("playingChange", json!({ "playing": false }), cx);
        }

        let stalls = self.wants && plays != Some(true);

        self.stalled = self.stalled.or(Some(now)).filter(|_| stalls);

        let buffering = (self.stalled).is_some_and(|since| now - since >= PATIENCE);

        if std::mem::replace(&mut self.buffering, buffering) != buffering {
            node.send("bufferingChange", json!({ "buffering": buffering }), cx);
        }
    }

    /// Tells the app where it is.
    fn report(&mut self, node: Node, cx: &mut App) {
        if let Some(player) = self.player.as_ref().filter(|_| self.ready) {
            let progress = json!({
                "buffered": player.buffered(),
                "duration": player.duration(),
                "position": player.position(),
            });

            self.progress = Some(cx.background_executor().now());
            node.send("progress", progress, cx);
        }
    }

    /// The player says that it has loaded.
    fn loaded(&mut self, loaded: &Loaded, node: Node, cx: &mut App) {
        let (width, height) = loaded.size;

        self.ready = true;
        self.size = (width > 0 && height > 0)
            .then(|| size(DevicePixels(width as i32), DevicePixels(height as i32)));

        if !std::mem::replace(&mut self.told, true) {
            let event = json!({ "duration": loaded.duration, "height": height, "width": width });

            node.send("load", event, cx);
        }

        // An app that keeps where a video was may have kept its end.
        let start = || {
            (node.prop("startAt", cx).as_f64())
                .filter(|at| !is_end(*at, loaded.duration))
                .unwrap_or_default()
        };
        let at = self.at.take().unwrap_or_else(start);

        if at > 0. || self.sought {
            self.entering = true;
            self.seek(at);
        } else if self.size.is_some() {
            self.waiting = Some(cx.background_executor().now());
        }

        if self.wants {
            self.start(node, cx);
        }

        self.redraw(cx);
    }

    /// Goes to a place in a video that has loaded.
    fn seek(&mut self, to: f64) {
        self.ended = false;

        if let Some(player) = &mut self.player {
            let end = match player.duration() {
                0. => f64::MAX,
                duration => duration,
            };

            player.seek(to.clamp(0., end));
        }
    }

    /// How big a picture is to be for it to be sharp where it is shown, and no bigger.
    fn sharp(&self) -> Option<(u32, u32)> {
        let (own, laid) = (self.size?, self.laid.as_ref()?);

        if laid.size.width <= Pixels::ZERO || laid.size.height <= Pixels::ZERO {
            return None;
        }

        let bounds = Bounds {
            origin: Default::default(),
            size: laid.size,
        };
        let shown = laid.fit.get_bounds(bounds, own).size;
        let part = |shown: Pixels, own: DevicePixels| {
            ((f32::from(shown) * laid.scale).round() as u32).clamp(1, own.0 as u32)
        };

        Some((part(shown.width, own.width), part(shown.height, own.height)))
    }

    /// Whether the frame it shows is not of the size it is shown at.
    // ponytail: only of one that is loaded. The first frame of one that waits for its turn stays as
    // it was made, and is soft if it is shown bigger. Load it again, once a size, if that is seen.
    fn is_stale(&self) -> bool {
        let has = self.picture.as_ref().map(|picture| {
            let size = picture.image.size(0);

            (size.width.0 as u32, size.height.0 as u32)
        });

        self.ready && self.waiting.is_none() && self.sharp().is_some_and(|size| has != Some(size))
    }
}

impl Video {
    fn of(node: Node, cx: &mut App) -> Rc<Self> {
        let video = node.keep(cx, |_| {
            Rc::new(Self {
                node,
                state: RefCell::default(),
            })
        });

        video.sync(cx);
        video
    }

    /// Reads its props: another `src` is another video.
    fn sync(&self, cx: &mut App) {
        let node = self.node;
        let src = node.prop("src", cx).as_str().unwrap_or_default().to_owned();
        let auto = match node.prop("autoPlay", cx) {
            Json::Bool(true) => AutoPlay::Always,
            Json::String(when) if when == "visible" => AutoPlay::Visible,
            _ => AutoPlay::Never,
        };
        let mut state = self.state.borrow_mut();

        if state.src.as_ref() != Some(&src) {
            let old = std::mem::take(&mut *state);

            // The app has the new one from here on, and it neither plays nor waits yet.
            if old.playing {
                node.send("playingChange", json!({ "playing": false }), cx);
            }

            if old.buffering {
                node.send("bufferingChange", json!({ "buffering": false }), cx);
            }

            *state = State {
                src: Some(src),
                auto,
                laid: old.laid,
                renewed: true,
                looked: old.looked,
                followed: old.followed,
                wants: auto == AutoPlay::Always,
                ..State::default()
            };
        } else if state.auto != auto {
            let was = std::mem::replace(&mut state.auto, auto);

            state.asked = None;
            state.go = false;
            state.rests = was == AutoPlay::Visible && auto == AutoPlay::Never;

            // From `"visible"` to `true` it goes on, if it plays.
            if state.rests || auto == AutoPlay::Visible {
                state.stop(node, cx);
            }
        }

        state.set(node, cx);
    }

    fn ask(self: &Rc<Self>, play: bool, cx: &mut App) {
        let mut state = self.state.borrow_mut();

        if state.auto == AutoPlay::Visible {
            state.asked = Some(play);
            state.late = false;
            state.redraw(cx);
        } else if play {
            state.start(self.node, cx);
        } else {
            state.stop(self.node, cx);
        }

        drop(state);
        self.look(cx);
    }

    fn seek(self: &Rc<Self>, to: f64, cx: &mut App) {
        let mut state = self.state.borrow_mut();

        state.sought = true;

        if state.ready {
            state.seek(to);
        } else {
            state.at = Some(to.max(0.));
        }

        drop(state);
        self.look(cx);
    }

    /// It is out of view.
    pub fn missed(&self) {
        self.state.borrow_mut().late = true;
    }

    /// Whether it has had another `src` since this was last asked.
    pub fn renewed(&self) -> bool {
        std::mem::take(&mut self.state.borrow_mut().renewed)
    }

    /// Whether it stands still in its turn, as at its end, or where it was sought to from there.
    pub fn rests(&self) -> bool {
        let state = self.state.borrow();

        state.go && !state.wants
    }

    /// Whether the size of its file is known.
    pub fn sized(&self) -> bool {
        self.state.borrow().size.is_some()
    }

    /// What the ref of a `"visible"` one has asked since the last frame, with this much of it in
    /// view. One that was out of view waits for enough: a sliver is not to stop the one that plays.
    pub fn asked(&self, share: f32) -> Option<bool> {
        let mut state = self.state.borrow_mut();

        if state.late && share < ENOUGH {
            return None;
        }

        let asked = state.asked.take()?;

        // So that it is done, even if it is what it was last told: it may have ended since.
        state.go = !asked;
        state.failed &= !asked;
        Some(asked)
    }

    pub fn failed(&self) -> bool {
        self.state.borrow().failed
    }

    /// Whether it plays by turns with the others in its window.
    pub fn shares(&self) -> bool {
        self.state.borrow().auto == AutoPlay::Visible
    }

    /// Whether it needs to be loaded for something to show.
    pub fn bare(&self) -> bool {
        let state = self.state.borrow();

        state.bare && state.player.is_none() && !state.failed
    }

    /// Loads it for its first frame.
    pub fn make_still(self: &Rc<Self>, cx: &mut App) {
        let shared = Shared::of(cx);

        shared.making.replace(Rc::downgrade(self));

        let mut state = self.state.borrow_mut();

        state.still = Some(cx.background_executor().now());
        state.open(self.node, cx);
        drop(state);
        self.look(cx);
    }

    pub fn unload(&self, cx: &mut App) {
        self.state.borrow_mut().unload(self.node, cx);
    }

    /// Whether it has the turn, and if so, whether it is to play and not only to be ready.
    pub fn turn(self: &Rc<Self>, turn: Option<bool>, cx: &mut App) {
        let mut state = self.state.borrow_mut();
        let go = turn == Some(true);
        let loads = turn.is_some() && state.player.is_none() && !state.failed;
        let turns = std::mem::replace(&mut state.go, go) != go;

        state.still = state.still.filter(|_| turn.is_none());

        if loads {
            state.open(self.node, cx);
        }

        if turns {
            // One that has just failed to open would only fail again.
            if go && !state.failed {
                state.start(self.node, cx);
            } else {
                state.stop(self.node, cx);
            }
        }

        drop(state);

        // This is asked after each frame, and most often nothing is new.
        if loads || turns {
            self.look(cx);
        }
    }

    /// Looks at the player for as long as there is something to see: it says nothing of itself.
    fn look(self: &Rc<Self>, cx: &mut App) {
        if std::mem::replace(&mut self.state.borrow_mut().looked, true) {
            return;
        }

        let video = Rc::downgrade(self);

        cx.spawn(async move |cx| {
            while let Some(wait) = cx.update(|cx| video.upgrade()?.poll(cx)) {
                cx.background_executor().timer(wait).await;
            }
        })
        .detach();
    }

    /// Looks at it once, and says how long until the next time, if there is to be one.
    fn poll(&self, cx: &mut App) -> Option<Duration> {
        self.sync(cx);

        let node = self.node;
        let now = cx.background_executor().now();
        let mut state = self.state.borrow_mut();

        if !state.ready
            && let Some(player) = state.player.as_mut()
        {
            match player.loaded() {
                Ok(Some(loaded)) => state.loaded(&loaded, node, cx),
                Ok(None) => {}
                Err(failure) => state.fail(failure, node, cx),
            }
        }

        match state.player.as_ref().and_then(Player::outcome) {
            Some(Ok(())) => {
                state.ended = true;
                state.stop(node, cx);
                node.send("end", json!({}), cx);
            }
            Some(Err(failure)) => state.fail(failure, node, cx),
            None => {}
        }

        if state.player.as_mut().is_some_and(Player::arrived) {
            state.entering = false;
            state.waiting = state.size.map(|_| now);

            let there = !state.player.as_ref().is_some_and(Player::seeking);

            if there && std::mem::take(&mut state.sought) {
                state.report(node, cx);
            }
        }

        let again = std::mem::take(&mut state.stale);
        let late = state.waiting.is_some_and(|since| now - since > FRAME);

        if again || state.waiting.is_some() {
            drop(state);

            let taken = self.take(again, cx);

            state = self.state.borrow_mut();

            if taken || late {
                state.waiting = None;
            }
        }

        // Something of the system's has paused it. At the end, it says so a moment later.
        if state.playing
            && state.wants
            && state.player.as_ref().is_some_and(|player| {
                player.plays() == Some(false) && player.position() < player.duration() - 0.1
            })
        {
            state.wants = false;
        }

        let rate = state.rate;

        if state.wants
            && state.ready
            && let Some(player) = &mut state.player
        {
            player.pace(rate);
        }

        state.tell(node, cx);

        let seeking = state.player.as_ref().is_some_and(Player::seeking);

        if state.playing
            && !seeking
            && (state.progress).is_none_or(|last| now - last >= PROGRESS - TICK / 2)
        {
            state.report(node, cx);
        }

        // It has what it was loaded for, or there is none.
        if state.still.is_some() && state.ready && !seeking && state.waiting.is_none() {
            // Without a height it was loaded for its size alone, and is yet to have its frame.
            state.tried = state.size.is_none() || state.sharp().is_some();
            state.unload(node, cx);
            // For the next one that needs it, in whichever window.
            cx.refresh_windows();
        }

        let loads = state.player.is_some() && !state.ready;
        let slow = loads && state.still.is_some_and(|since| now - since > FRAME);
        let shared = Shared::of(cx);

        if slow && std::ptr::eq(shared.making.borrow().as_ptr(), self) {
            shared.making.take();
            cx.refresh_windows();
        }

        let wait = if loads || seeking || state.waiting.is_some() || state.stale {
            Some(SOON)
        } else {
            state.wants.then_some(TICK)
        };

        state.looked = wait.is_some();
        wait
    }

    /// Takes the frame that shows now for its picture, if there is another, or `again`.
    fn take(&self, again: bool, cx: &mut App) -> bool {
        let mut state = self.state.borrow_mut();
        let state = &mut *state;

        if state.entering {
            return false;
        }

        let (Some(sharp), Some(size), Some(player)) =
            (state.sharp(), state.size, state.player.as_mut())
        else {
            return false;
        };
        let Some(image) = player
            .frame(sharp, again)
            .and_then(|pixels| RgbaImage::from_raw(sharp.0, sharp.1, pixels))
        else {
            return false;
        };
        // GPUI lets go of what it has of the one before once that is dropped, which is here.
        let picture = Picture {
            image: Arc::new(RenderImage::new(vec![Frame::new(image)])),
            size,
        };

        if std::mem::take(&mut state.bare)
            && state.auto == AutoPlay::Visible
            && let Some(src) = &state.src
        {
            Shared::of(cx).keep(src, &picture);
        }

        state.picture = Some(picture);
        state.redraw(cx);
        true
    }

    /// Looks for a new frame in each one of the window's for as long as it plays, and has the
    /// window drawn again only for that.
    fn follow(self: &Rc<Self>, window: &Window) {
        if std::mem::replace(&mut self.state.borrow_mut().followed, true) {
            return;
        }

        let video = Rc::downgrade(self);

        window.on_next_frame(move |window, cx| {
            let Some(video) = video.upgrade() else {
                return;
            };

            video.state.borrow_mut().followed = false;

            // Once it is drawn with the new one, it goes on, if it is still there to be seen.
            if !video.take(false, cx) && video.state.borrow().wants {
                video.follow(window);
            }
        });
    }

    fn laid(self: &Rc<Self>, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
        let mut state = self.state.borrow_mut();

        state.laid = Some(Laid {
            view: window.current_view(),
            size: bounds.size,
            scale: window.scale_factor(),
            fit: element::fit(self.node, cx),
        });

        let shared = state.auto == AutoPlay::Visible;
        let shows = !bounds.intersect(&window.content_mask().bounds).is_empty();
        let follows = shows && state.wants && state.ready && state.size.is_some();
        // One that plays has the next frame in the new size.
        // ponytail: one that is paused is scaled again in each frame its size changes in, which
        // takes a millisecond or two. Wait for it to settle if many are resized together.
        let stale = shows && !state.wants && state.is_stale();

        state.stale |= stale;
        drop(state);

        if shared {
            stage::note(self, bounds, window, cx);
        }

        if follows {
            self.follow(window);
        }

        if stale {
            self.look(cx);
        }
    }
}

fn draw(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let video = Video::of(node, cx);
    let mut state = video.state.borrow_mut();

    // The others are loaded as they get the turn.
    let loads =
        state.auto != AutoPlay::Visible && state.player.is_none() && !state.failed && !state.rests;

    if loads {
        state.open(node, cx);
    }

    let mut picture = state.picture.clone();
    let mut bare = false;

    if picture.is_none() {
        bare = node.prop("poster", cx).as_str().is_none();
        picture = if bare {
            Shared::of(cx).still(state.src.as_deref().unwrap_or_default())
        } else {
            element::poster(node, window, cx)
        };
        bare &= picture.is_none() && !state.tried;
    }

    let size = state.size.or(picture.as_ref().map(|picture| picture.size));

    state.bare = bare;
    drop(state);

    if loads {
        video.look(cx);
    }

    let laid = {
        let video = Rc::downgrade(&video);

        move |bounds, window: &mut Window, cx: &mut App| {
            if let Some(video) = video.upgrade() {
                video.laid(bounds, window, cx);
            }
        }
    };

    element::draw(node, picture, size, laid, window, cx)
}
