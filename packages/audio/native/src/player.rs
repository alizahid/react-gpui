//! One player: the track that is current, the one that is to follow it without a gap, and what
//! has become of them since JavaScript was last told.

use std::{
    path::Path,
    ptr::NonNull,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use block2::RcBlock;
use objc2::{
    MainThreadMarker, MainThreadOnly,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObjectProtocol, ProtocolObject},
};
use objc2_av_foundation::{
    AVError, AVFoundationErrorDomain, AVPlayerActionAtItemEnd, AVPlayerItem,
    AVPlayerItemDidPlayToEndTimeNotification, AVPlayerItemFailedToPlayToEndTimeErrorKey,
    AVPlayerItemFailedToPlayToEndTimeNotification, AVPlayerItemStatus, AVPlayerTimeControlStatus,
    AVQueuePlayer, NSValueAVFoundationExtensions,
};
use objc2_core_media::CMTime;
use objc2_foundation::{
    NSError, NSNotification, NSNotificationCenter, NSNotificationName, NSString, NSURL,
    NSURLErrorDomain, NSURLErrorFileDoesNotExist, NSUnderlyingErrorKey,
};
use react_gpui::{Json, json};

/// How often a player that plays is looked at.
const TICK: Duration = Duration::from_millis(250);
/// The same, while it is on its way to: soon enough for a spinner to stop as the sound starts.
const SOON: Duration = Duration::from_millis(50);
/// What is told sooner than this after the last time is kept for later: it may be looked at more
/// often for another player's sake. A look can come a little early, so it is less than a tick.
const RECENT: Duration = Duration::from_millis(200);
/// How long it waits before that is called buffering. A file on disk takes a moment too.
const PATIENCE: Duration = Duration::from_millis(200);

/// Whether a `src` is something to fetch, and not a file. The same as an `<Image>`'s.
pub fn remote(src: &str) -> bool {
    src.starts_with("http://") || src.starts_with("https://")
}

/// Why a track does not play: one of `MediaErrorCode`, and the system's own words.
#[derive(Clone)]
struct Failure {
    code: &'static str,
    message: String,
}

impl Failure {
    fn new(code: &'static str, message: &str) -> Self {
        Self {
            code,
            message: message.to_owned(),
        }
    }

    fn of(error: &NSError, remote: bool) -> Self {
        let domain = error.domain();
        // SAFETY: they are constants of the system's.
        let (network, playback, underlying) = unsafe {
            (
                NSURLErrorDomain,
                AVFoundationErrorDomain,
                NSUnderlyingErrorKey,
            )
        };
        let beneath = error
            .userInfo()
            .objectForKey(underlying)
            .and_then(|error| error.downcast::<NSError>().ok());
        let code = AVError(error.code());
        let code = if *domain == *network && error.code() == NSURLErrorFileDoesNotExist {
            "notFound"
        } else if *domain == *network
            || beneath.is_some_and(|error| *error.domain() == *network)
            // What a server says instead of the file, such as 403, is taken for a damaged one.
            || remote && code == AVError::FailedToLoadMediaData
        {
            "network"
        } else if playback.is_some_and(|playback| *domain == *playback)
            && [AVError::FileFormatNotRecognized, AVError::DecoderNotFound].contains(&code)
        {
            "unsupported"
        } else {
            "decode"
        };
        let what = error.localizedDescription().to_string();
        let message = match error.localizedFailureReason() {
            Some(why) => format!("{what}: {why}"),
            None => what,
        };

        Self { code, message }
    }
}

/// How a track came out: at its end, or not.
type Outcome = Arc<Mutex<Option<Result<(), Failure>>>>;

/// A track as the system has it. The same track twice in a row is two of these.
struct Item {
    /// What JavaScript calls it.
    key: u64,
    src: String,
    item: Retained<AVPlayerItem>,
    outcome: Outcome,
    observers: [Retained<ProtocolObject<dyn NSObjectProtocol>>; 2],
    /// How many seeks are under way. Until they are done the item is where it was before.
    seeks: Arc<AtomicUsize>,
    sought: f64,
}

/// Has `told` called with each of these notifications there is of the item.
fn observe(
    item: &AVPlayerItem,
    name: &NSNotificationName,
    told: impl Fn(&NSNotification) + Send + 'static,
) -> Retained<ProtocolObject<dyn NSObjectProtocol>> {
    let block = RcBlock::new(move |sent: NonNull<NSNotification>| {
        // SAFETY: the notification is there for as long as it is being sent.
        told(unsafe { sent.as_ref() });
    });
    let object: &AnyObject = item;

    // SAFETY: the block may be called on any thread, and what it has may go to any.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(name),
            Some(object),
            None,
            &block,
        )
    }
}

impl Item {
    /// Has the system start on it, once it is in a player.
    fn new(key: u64, src: &str, root: &Path, thread: MainThreadMarker) -> Self {
        let remote = remote(src);
        let path = root.join(src);
        let file = || NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let mut outcome = None;
        let url = if remote {
            NSURL::URLWithString(&NSString::from_str(src)).unwrap_or_else(|| {
                outcome = Some(Err(Failure::new("notFound", "it is not a URL")));
                file()
            })
        } else {
            // The system has no word of its own for this.
            if !path.exists() {
                outcome = Some(Err(Failure::new("notFound", "there is no such file")));
            }

            file()
        };
        // SAFETY: this is the main thread, and the URL is one.
        let item = unsafe { AVPlayerItem::initWithURL(AVPlayerItem::alloc(thread), &url) };
        let outcome = Arc::new(Mutex::new(outcome));
        let tell = |outcome: &Outcome, how| {
            *outcome.lock().unwrap_or_else(PoisonError::into_inner) = Some(how);
        };
        // SAFETY: the names are constants of the system's.
        let (ended, failed) = unsafe {
            (
                AVPlayerItemDidPlayToEndTimeNotification,
                AVPlayerItemFailedToPlayToEndTimeNotification,
            )
        };
        let observers = [
            observe(&item, ended, {
                let outcome = outcome.clone();

                move |_| tell(&outcome, Ok(()))
            }),
            observe(&item, failed, {
                let outcome = outcome.clone();

                move |sent| {
                    // SAFETY: the key is a constant of the system's.
                    let key = unsafe { AVPlayerItemFailedToPlayToEndTimeErrorKey };
                    let error = sent
                        .userInfo()
                        .and_then(|info| info.objectForKey(key))
                        .and_then(|error| error.downcast::<NSError>().ok());
                    let failure = match error {
                        Some(error) => Failure::of(&error, remote),
                        None => Failure::new("decode", "it broke off"),
                    };

                    tell(&outcome, Err(failure));
                }
            }),
        ];

        Self {
            key,
            src: src.to_owned(),
            item,
            outcome,
            observers,
            seeks: Arc::default(),
            sought: 0.,
        }
    }

    fn status(&self) -> AVPlayerItemStatus {
        // SAFETY: an item is only ever on the main thread, as its type has it.
        unsafe { self.item.status() }
    }

    fn outcome(&self) -> Option<Result<(), Failure>> {
        self.outcome
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn failure(&self) -> Option<Failure> {
        match (self.outcome(), self.status()) {
            (Some(Err(failure)), _) => Some(failure),
            (_, AVPlayerItemStatus::Failed) => {
                // SAFETY: as above.
                let error = unsafe { self.item.error() };

                Some(match error {
                    Some(error) => Failure::of(&error, remote(&self.src)),
                    None => Failure::new("decode", "it cannot be played"),
                })
            }
            // Such as a web page: it is over before it was ever something to play.
            (Some(Ok(())), AVPlayerItemStatus::Unknown) => {
                Some(Failure::new("decode", "there is nothing in it to play"))
            }
            _ => None,
        }
    }

    fn ended(&self) -> bool {
        matches!(self.outcome(), Some(Ok(())))
    }

    /// Where it is, in seconds.
    fn position(&self) -> f64 {
        if self.seeks.load(Ordering::Acquire) > 0 {
            return self.sought;
        }

        // SAFETY: as above.
        finite(unsafe { self.item.currentTime() })
    }

    /// How long it is, or 0 for as long as that is not known.
    fn duration(&self) -> f64 {
        // SAFETY: as above.
        finite(unsafe { self.item.duration() })
    }

    /// Up to where it is there to be played without waiting.
    fn buffered(&self) -> f64 {
        let position = self.position();

        // SAFETY: as above, and the values are time ranges.
        unsafe {
            self.item
                .loadedTimeRanges()
                .iter()
                .map(|range| range.CMTimeRangeValue())
                .map(|range| {
                    let start = finite(range.start);

                    (start, start + finite(range.duration))
                })
                .find(|&(start, end)| start <= position && position <= end)
                .map_or(position, |(_, end)| end)
        }
    }

    fn seek(&mut self, player: &AVQueuePlayer, position: f64) {
        // The system refuses a time that is out of all reason, and with it the whole app.
        let position = position.clamp(0., 1e9);
        let seeks = self.seeks.clone();
        let done = RcBlock::new(move |_: Bool| {
            seeks.fetch_sub(1, Ordering::Release);
        });

        *self.outcome.lock().unwrap_or_else(PoisonError::into_inner) = None;
        self.sought = position;
        self.seeks.fetch_add(1, Ordering::Release);

        // SAFETY: the player is on the main thread. The block may be called on any, once, and so
        // may what is in it.
        unsafe {
            let exactly = CMTime::with_seconds(0., 600);

            player.seekToTime_toleranceBefore_toleranceAfter_completionHandler(
                CMTime::with_seconds(position, 44_100),
                exactly,
                exactly,
                &done,
            );
        }
    }
}

impl Drop for Item {
    fn drop(&mut self) {
        let center = NSNotificationCenter::defaultCenter();

        for observer in &self.observers {
            let observer: &AnyObject = (**observer).as_ref();

            // SAFETY: it is what the center gave for it.
            unsafe { center.removeObserver(observer) };
        }
    }
}

/// A time in seconds, with 0 for one that is not known or has no end.
fn finite(time: CMTime) -> f64 {
    // SAFETY: it takes any time there is.
    let seconds = unsafe { time.seconds() };

    if seconds.is_finite() {
        seconds.max(0.)
    } else {
        0.
    }
}

fn load(track: &Json, root: &Path, thread: MainThreadMarker) -> Option<Item> {
    let key = track["key"].as_u64()?;

    Some(Item::new(
        key,
        track["src"].as_str().unwrap_or_default(),
        root,
        thread,
    ))
}

pub struct Player {
    player: Retained<AVQueuePlayer>,
    current: Option<Item>,
    next: Option<Item>,
    /// What JavaScript wants. The system may still be waiting for something to play.
    playing: bool,
    rate: f32,
    /// JavaScript counts up each time it goes to a track or to a place in one. What is said on
    /// either side with an older count is about something that is over.
    pub turn: u64,
    /// Whether JavaScript shows how far it is.
    watched: bool,
    /// Since when it has been about to play.
    waiting: Option<Instant>,
    /// What JavaScript was last told: whether it buffers, whether it is heard, and how far it is.
    status: Option<(bool, bool)>,
    progress: Option<([f64; 3], Instant)>,
    /// Whether it plays a track that has a title, so that the system can show it.
    pub titled: bool,
}

impl Player {
    pub fn new(thread: MainThreadMarker) -> Self {
        Self {
            // SAFETY: this is the main thread.
            player: unsafe { AVQueuePlayer::new(thread) },
            current: None,
            next: None,
            playing: false,
            rate: 1.,
            turn: 0,
            watched: false,
            waiting: None,
            status: None,
            progress: None,
            titled: false,
        }
    }

    /// Makes it as JavaScript has it. Gives what there is to tell JavaScript in return.
    pub fn set(&mut self, wanted: &Json, root: &Path, thread: MainThreadMarker) -> Vec<Json> {
        let (over, mut news) = self.look();
        let turn = wanted["turn"].as_u64().unwrap_or_default();

        // JavaScript has not heard yet that the track it speaks of is over. Once it has, it says
        // what is to come instead.
        if over && turn == self.turn {
            return news;
        }

        let playing = wanted["playing"] == true;
        let volume = wanted["volume"].as_f64().unwrap_or_default() as f32;
        let mut fresh = false;

        self.rate = wanted["playbackRate"].as_f64().unwrap_or(1.) as f32;
        self.playing = playing;

        // SAFETY: a player is only ever on the main thread, as its type has it. An item goes into
        // one player, once.
        unsafe {
            // Both before there is anything new to hear.
            self.player.setVolume(volume);

            if !playing {
                self.player.pause();
            }

            let key = wanted["current"]["key"].as_u64();

            if key != self.current.as_ref().map(|item| item.key) {
                fresh = true;
                self.current = match self.next.take() {
                    // It is there already, and starts at once. One that failed then is tried again
                    // now.
                    Some(next) if Some(next.key) == key && next.failure().is_none() => {
                        if !self.has(&next) {
                            self.player.advanceToNextItem();
                        }

                        Some(next)
                    }
                    _ => {
                        self.player.removeAllItems();

                        let item = load(&wanted["current"], root, thread);

                        if let Some(item) = &item {
                            self.player.insertItem_afterItem(&item.item, None);
                        }

                        item
                    }
                };
                self.anew();
            }

            if wanted["next"]["key"].as_u64() != self.next.as_ref().map(|item| item.key) {
                if let Some(next) = self.next.take() {
                    self.player.removeItem(&next.item);
                }

                self.next = load(&wanted["next"], root, thread);

                if let Some(next) = &self.next {
                    self.player.insertItem_afterItem(&next.item, None);
                }
            }

            // With nothing to go on to, the player would let go of the last track, and could not
            // start it again.
            self.player.setActionAtItemEnd(if self.next.is_some() {
                AVPlayerActionAtItemEnd::Advance
            } else {
                AVPlayerActionAtItemEnd::Pause
            });

            if turn != self.turn {
                let position = wanted["position"].as_f64().unwrap_or_default();

                self.turn = turn;
                self.progress = None;

                if let Some(item) = &mut self.current
                    && (position > 0. || !fresh)
                {
                    item.seek(&self.player, position);
                }
            }

            // This starts it too, and `play` with a rate of its own is not on every macOS.
            if playing && self.player.rate() != self.rate {
                self.player.setRate(self.rate);
            }
        }

        // One that starts to show how far it is starts with where that is.
        let watched = wanted["watched"] == true;

        if watched && !self.watched {
            self.progress = None;
        }

        self.watched = watched;
        news.extend(self.news().1);
        news
    }

    /// Whether this is the item the system is at.
    fn has(&self, item: &Item) -> bool {
        // SAFETY: as above.
        unsafe { self.player.currentItem() }.is_some_and(|current| current == item.item)
    }

    /// Nothing that was said of the last track is true of this one.
    fn anew(&mut self) {
        self.waiting = None;
        self.status = None;
        self.progress = None;
    }

    /// Whether the current track is over, by itself or by failing, and what to say of that.
    fn look(&mut self) -> (bool, Vec<Json>) {
        let Some(item) = &self.current else {
            return (false, Vec::new());
        };
        let turn = self.turn;

        if let Some(Failure { code, message }) = item.failure() {
            let message = format!("{}: {message}", item.src);

            // SAFETY: as above. An item that is not in there any more is no trouble.
            unsafe { self.player.removeItem(&item.item) };
            self.current = None;

            return (
                true,
                vec![json!({ "type": "fail", "turn": turn, "code": code, "message": message })],
            );
        }

        if self.has(item) {
            if self.next.is_some() || !item.ended() {
                return (false, Vec::new());
            }

            // Said once.
            *item.outcome.lock().unwrap_or_else(PoisonError::into_inner) = None;
        } else if let Some(next) = self.next.take().filter(|next| next.failure().is_none()) {
            let key = next.key;

            // SAFETY: as above.
            unsafe {
                self.player
                    .setActionAtItemEnd(AVPlayerActionAtItemEnd::Pause);
            }
            self.current = Some(next);
            self.anew();

            return (
                true,
                vec![json!({ "type": "advance", "turn": turn, "track": key })],
            );
        } else {
            self.current = None;
        }

        (true, vec![json!({ "type": "end", "turn": turn })])
    }

    /// What there is to tell JavaScript, and whether the current track is over.
    pub fn news(&mut self) -> (bool, Vec<Json>) {
        let (over, mut news) = self.look();
        let Some(item) = self.current.as_ref().filter(|_| !over) else {
            return (over, news);
        };
        let turn = self.turn;
        // SAFETY: as above.
        let status = unsafe { self.player.timeControlStatus() };

        // The system stopped it, and nobody here.
        if self.playing && status == AVPlayerTimeControlStatus::Paused {
            self.playing = false;
            news.push(json!({ "type": "pause", "turn": turn }));
        }

        let buffers = status == AVPlayerTimeControlStatus::WaitingToPlayAtSpecifiedRate
            && self.waiting.get_or_insert_with(Instant::now).elapsed() >= PATIENCE;
        let heard = status == AVPlayerTimeControlStatus::Playing;

        if status != AVPlayerTimeControlStatus::WaitingToPlayAtSpecifiedRate {
            self.waiting = None;
        }

        if self.status != Some((buffers, heard)) {
            self.status = Some((buffers, heard));
            news.push(json!({
                "type": "status",
                "turn": turn,
                "buffering": buffers,
                "heard": heard,
            }));
        }

        let progress = [item.position(), item.duration(), item.buffered()];
        let [position, duration, buffered] = progress;
        // JavaScript keeps a seek within the duration, whether it shows it or not.
        let told = match self.progress {
            Some((last, _)) if last[1] != duration => false,
            Some((last, at)) if self.watched => {
                last == progress || self.playing && at.elapsed() < RECENT
            }
            Some(_) => true,
            None => false,
        };

        if !told {
            self.progress = Some((progress, Instant::now()));
            news.push(json!({
                "type": "progress",
                "turn": turn,
                "position": position,
                "duration": duration,
                "buffered": buffered,
            }));
        }

        (over, news)
    }

    /// When to look at it again. Nothing comes of looking at one that neither plays nor loads.
    pub fn due(&self) -> Option<Duration> {
        let item = self.current.as_ref()?;

        if self.waiting.is_some()
            || item.status() == AVPlayerItemStatus::Unknown
            || item.seeks.load(Ordering::Acquire) > 0
        {
            return Some(SOON);
        }

        let left = (item.duration() - item.position()) / f64::from(self.rate);

        // As it ends, and not up to a tick later.
        self.playing.then(|| {
            if left > 0. {
                Duration::from_secs_f64(left + 0.01).min(TICK)
            } else if item.duration() > 0. {
                SOON
            } else {
                TICK
            }
        })
    }

    pub fn playing(&self) -> bool {
        self.playing
    }

    /// Where it is, how long it is, and how fast it goes just now.
    pub fn now(&self) -> [f64; 3] {
        let (position, duration) =
            (self.current.as_ref()).map_or((0., 0.), |item| (item.position(), item.duration()));

        [
            position,
            duration,
            if self.playing && matches!(self.status, Some((_, true))) {
                self.rate.into()
            } else {
                0.
            },
        ]
    }

    /// Where it is, unless JavaScript has gone on since to where it knows of itself.
    pub fn position(&self, turn: Option<u64>) -> Option<f64> {
        (turn == Some(self.turn))
            .then_some(self.current.as_ref()?)
            .map(Item::position)
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        // SAFETY: as above. The system goes on with a player for a while after it is let go of.
        unsafe {
            self.player.pause();
            self.player.removeAllItems();
        }
    }
}
