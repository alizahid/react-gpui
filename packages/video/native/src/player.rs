//! Apple's player of one video: what it is asked, what it says, and its frames as pictures.
//! All of it is on the main thread.

use std::{
    cell::{Cell, RefCell},
    path::Path,
    ptr::{NonNull, null, null_mut},
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use block2::RcBlock;
use objc2::{
    AnyThread, MainThreadMarker, MainThreadOnly,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObjectProtocol, ProtocolObject},
};
use objc2_av_foundation::{
    AVError, AVFoundationErrorDomain, AVMediaCharacteristicContainsHDRVideo, AVMediaTypeVideo,
    AVPlayer, AVPlayerActionAtItemEnd, AVPlayerItem, AVPlayerItemDidPlayToEndTimeNotification,
    AVPlayerItemFailedToPlayToEndTimeErrorKey, AVPlayerItemFailedToPlayToEndTimeNotification,
    AVPlayerItemStatus, AVPlayerItemVideoOutput, AVPlayerTimeControlStatus,
    AVVideoColorPrimaries_ITU_R_709_2, AVVideoColorPrimariesKey, AVVideoColorPropertiesKey,
    AVVideoTransferFunction_ITU_R_709_2, AVVideoTransferFunctionKey,
    AVVideoYCbCrMatrix_ITU_R_709_2, AVVideoYCbCrMatrixKey, NSValueAVFoundationExtensions,
};
use objc2_core_foundation::{CFRetained, CFType, CGAffineTransform};
use objc2_core_media::CMTime;
use objc2_core_video::{
    CVPixelBuffer, CVPixelBufferCreateWithBytes, kCVPixelBufferPixelFormatTypeKey,
    kCVPixelFormatType_32BGRA, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
};
use objc2_foundation::{
    NSDictionary, NSError, NSNotification, NSNotificationCenter, NSNotificationName, NSNumber,
    NSOperationQueue, NSString, NSURL, NSURLErrorDomain, NSURLErrorFileDoesNotExist,
};

use crate::Failure;

// objc2 has no part of this that the workspace uses, and it is one object with one method.
#[link(name = "VideoToolbox", kind = "framework")]
unsafe extern "C" {
    fn VTPixelTransferSessionCreate(allocator: *const CFType, made: *mut *mut CFType) -> i32;
    fn VTPixelTransferSessionTransferImage(
        session: &CFType,
        from: &CVPixelBuffer,
        to: &CVPixelBuffer,
    ) -> i32;
}

/// What is known of a video once it is loaded.
pub struct Loaded {
    pub duration: f64,
    /// As it is shown, in its own pixels. Zero for a file with only sound.
    pub size: (u32, u32),
}

type Observer = Retained<ProtocolObject<dyn NSObjectProtocol>>;

pub struct Player {
    player: Retained<AVPlayer>,
    item: Retained<AVPlayerItem>,
    observers: [Observer; 2],
    remote: bool,
    /// Where its frames come from, and how each is to be turned to be upright. There once it has
    /// loaded.
    output: Option<(Retained<AVPlayerItemVideoOutput>, CGAffineTransform)>,
    /// What scales them.
    scaler: Option<CFRetained<CFType>>,
    looping: Rc<Cell<bool>>,
    /// How it came out: at its end, or not.
    outcome: Rc<RefCell<Option<Result<(), Failure>>>>,
    /// Where it is on its way to, and whether it is there.
    seek: Option<(f64, Arc<AtomicBool>)>,
    /// Where it is to go after that.
    next: Option<f64>,
    /// Where it was when it was last looked at, if it played.
    was: Option<f64>,
}

impl Failure {
    fn of(error: Option<&NSError>, remote: bool) -> Self {
        let Some(error) = error else {
            return Self::new(if remote { "network" } else { "decode" }, "it broke off");
        };
        let domain = error.domain();
        // SAFETY: they are constants of the system's.
        let (network, playback) = unsafe { (NSURLErrorDomain, AVFoundationErrorDomain) };
        let ours = playback.is_some_and(|playback| *domain == *playback);
        let code = if *domain == *network {
            if error.code() == NSURLErrorFileDoesNotExist {
                "notFound"
            } else {
                "network"
            }
        } else {
            match AVError(error.code()) {
                AVError::FileFormatNotRecognized
                | AVError::DecoderNotFound
                | AVError::OperationNotSupportedForAsset
                    if ours =>
                {
                    "unsupported"
                }
                AVError::ServerIncorrectlyConfigured | AVError::FailedToLoadMediaData if ours => {
                    "network"
                }
                // It has no word of its own for a plain `http` address that the system refuses.
                AVError::Unknown if ours && remote => "network",
                _ => "decode",
            }
        };
        let what = error.localizedDescription().to_string();

        match error.localizedFailureReason() {
            Some(why) => Self::new(code, &format!("{what}: {why}")),
            None => Self::new(code, &what),
        }
    }
}

fn time(seconds: f64) -> CMTime {
    // SAFETY: it only makes a value. The scale is the one Apple has for video.
    unsafe { CMTime::with_seconds(seconds, 600) }
}

/// In seconds, and zero for what has no end or is not known.
fn seconds(time: CMTime) -> f64 {
    // SAFETY: it only reads the value.
    let seconds = unsafe { time.seconds() };

    if seconds.is_finite() { seconds } else { 0. }
}

fn observe(
    item: &AVPlayerItem,
    name: &NSNotificationName,
    told: impl Fn(&NSNotification) + 'static,
) -> Observer {
    let block = RcBlock::new(move |sent: NonNull<NSNotification>| {
        // SAFETY: the notification is there for as long as it is being sent.
        told(unsafe { sent.as_ref() });
    });
    let object: &AnyObject = item;

    // SAFETY: on the main queue the block stays on the thread it was made on.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(name),
            Some(object),
            Some(&NSOperationQueue::mainQueue()),
            &block,
        )
    }
}

/// Gives the frames as they are decoded. They are scaled after that: an output that scales has to
/// be replaced for another size, and AVFoundation starts the video over for that.
fn output(wide: bool) -> Retained<AVPlayerItemVideoOutput> {
    let format = NSNumber::new_u32(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange);
    // SAFETY: it is a constant of the system's.
    let key = unsafe { kCVPixelBufferPixelFormatTypeKey };
    let mut keys = vec![NSString::from_str(&key.to_string())];
    let mut values: Vec<Retained<AnyObject>> = vec![format.into()];

    // What is in a wider range of colours is brought into the one the window has. What is not is
    // left alone: asked for this, AVFoundation shifts the colours of a BT.601 video.
    // SAFETY: they are constants of the system's.
    if wide
        && let Some((name, properties)) = unsafe {
            (|| {
                Some((
                    AVVideoColorPropertiesKey?,
                    NSDictionary::from_slices(
                        &[
                            AVVideoColorPrimariesKey?,
                            AVVideoTransferFunctionKey?,
                            AVVideoYCbCrMatrixKey?,
                        ],
                        &[
                            AVVideoColorPrimaries_ITU_R_709_2?,
                            AVVideoTransferFunction_ITU_R_709_2?,
                            AVVideoYCbCrMatrix_ITU_R_709_2?,
                        ],
                    ),
                ))
            })()
        }
    {
        keys.push(NSString::from_str(&name.to_string()));
        values.push(properties.into());
    }

    let keys: Vec<&NSString> = keys.iter().map(|key| &**key).collect();
    let settings = NSDictionary::from_retained_objects(&keys, &values);

    // SAFETY: the settings are ones it knows, each with a value of its type.
    unsafe {
        AVPlayerItemVideoOutput::initWithOutputSettings(
            AVPlayerItemVideoOutput::alloc(),
            Some(&settings),
        )
    }
}

/// The turn by quarters, or the mirroring, in what a file says, which may be anything. The size
/// has what it scales by in it, and what is turned by any other angle is shown as it is.
fn quarters(by: CGAffineTransform) -> CGAffineTransform {
    let sign = |part: f64| {
        if part.abs() < 0.001 {
            0.
        } else {
            part.signum()
        }
    };
    let [a, b, c, d] = match [by.a, by.b, by.c, by.d].map(sign) {
        [a, 0., 0., d] if a * d != 0. => [a, 0., 0., d],
        [0., b, c, 0.] if b * c != 0. => [0., b, c, 0.],
        _ => [1., 0., 0., 1.],
    };

    CGAffineTransform {
        a,
        b,
        c,
        d,
        tx: 0.,
        ty: 0.,
    }
}

/// The pixels of a picture so big, turned as `by` says. It is only ever by quarters, or mirrored.
fn turn(from: &[u8], (width, height): (usize, usize), by: CGAffineTransform) -> Vec<u8> {
    let [a, b, c, d] = [by.a, by.b, by.c, by.d].map(|part| part.round() as isize);
    let (wide, high) = if a == 0 {
        (height, width)
    } else {
        (width, height)
    };
    // Where the first pixel comes from, and how far on the next one in a row and in a column is.
    let first = |x: isize, y: isize, size: usize| if x + y < 0 { size as isize - 1 } else { 0 };
    let row = width as isize;
    let start = first(a, b, width) + first(c, d, height) * row;
    let (right, down) = (a + c * row, b + d * row);
    let mut to = Vec::with_capacity(from.len());

    for y in 0..high as isize {
        for x in 0..wide as isize {
            let at = (start + x * right + y * down) as usize * 4;

            to.extend_from_slice(&from[at..at + 4]);
        }
    }

    to
}

impl Player {
    /// Has the system start on it.
    pub fn open(root: &Path, src: &str) -> Result<Self, Failure> {
        let thread = MainThreadMarker::new()
            .ok_or_else(|| Failure::new("decode", "this is not the main thread"))?;
        let remote = src.starts_with("http://") || src.starts_with("https://");
        let url = if remote {
            NSURL::URLWithString(&NSString::from_str(src))
                .ok_or_else(|| Failure::new("notFound", &format!("{src} is not a URL")))?
        } else {
            let path = root.join(src);

            // The system has no word of its own for this.
            if !path.is_file() {
                let message = format!("there is no file {}", path.display());

                return Err(Failure::new("notFound", &message));
            }

            NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
        };
        // SAFETY: this is the main thread.
        let (item, player) = unsafe {
            let item = AVPlayerItem::initWithURL(AVPlayerItem::alloc(thread), &url);
            let player = AVPlayer::playerWithPlayerItem(Some(&item), thread);

            (item, player)
        };
        let looping = Rc::new(Cell::new(false));
        let outcome = Rc::new(RefCell::new(None));
        // SAFETY: the names are constants of the system's.
        let (ended, failed) = unsafe {
            (
                AVPlayerItemDidPlayToEndTimeNotification,
                AVPlayerItemFailedToPlayToEndTimeNotification,
            )
        };
        let observers = [
            observe(&item, ended, {
                let (player, looping, outcome) = (player.clone(), looping.clone(), outcome.clone());

                move |_| {
                    if looping.get() {
                        // Here, and not when it is next looked at, for the gap to be short.
                        // SAFETY: this is the main thread.
                        unsafe {
                            player.seekToTime_toleranceBefore_toleranceAfter(
                                time(0.),
                                time(0.),
                                time(0.),
                            );
                        }
                    } else {
                        outcome.replace(Some(Ok(())));
                    }
                }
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

                    outcome.replace(Some(Err(Failure::of(error.as_deref(), remote))));
                }
            }),
        ];

        Ok(Self {
            player,
            item,
            observers,
            remote,
            output: None,
            scaler: None,
            looping,
            outcome,
            seek: None,
            next: None,
            was: None,
        })
    }

    /// What it has loaded, once it has. Until then nothing may be asked of it but [`Player::set`].
    pub fn loaded(&mut self) -> Result<Option<Loaded>, Failure> {
        // SAFETY: all of it is asked on the main thread, of an item that says it has loaded.
        unsafe {
            match self.item.status() {
                AVPlayerItemStatus::ReadyToPlay => {}
                AVPlayerItemStatus::Failed => {
                    return Err(Failure::of(self.item.error().as_deref(), self.remote));
                }
                _ => return Ok(None),
            }

            let size = self.item.presentationSize();
            let track = (self.item.tracks().iter())
                .filter_map(|track| track.assetTrack())
                .find(|track| AVMediaTypeVideo.is_some_and(|video| *track.mediaType() == *video));

            if let Some(track) = track {
                // It would play its sound, and nothing for its picture, without a word.
                if !track.isPlayable() {
                    let message = "the system does not play this kind of video";

                    return Err(Failure::new("unsupported", message));
                }

                let wide = AVMediaCharacteristicContainsHDRVideo
                    .is_some_and(|wide| track.hasMediaCharacteristic(wide));
                let output = output(wide);

                self.item.addOutput(&output);
                self.output = Some((output, quarters(track.preferredTransform())));
            }

            Ok(Some(Loaded {
                duration: seconds(self.item.duration()),
                size: (size.width.round() as u32, size.height.round() as u32),
            }))
        }
    }

    /// What may change at any time.
    pub fn set(&self, volume: f32, muted: bool, looping: bool) {
        self.looping.set(looping);

        // SAFETY: this is the main thread.
        unsafe {
            self.player.setVolume(volume);
            self.player.setMuted(muted);
            self.player.setActionAtItemEnd(if looping {
                AVPlayerActionAtItemEnd::None
            } else {
                AVPlayerActionAtItemEnd::Pause
            });
        }
    }

    /// Starts it at this rate, if it is paused.
    pub fn play(&self, rate: f32) {
        if self.plays() == Some(false) {
            // SAFETY: this is the main thread, and the rate is not zero.
            unsafe { self.player.setRate(rate) };
        }
    }

    /// Has one that plays do so at this rate. It is to be called each time it is looked at.
    pub fn pace(&mut self, rate: f32) {
        // SAFETY: this is the main thread.
        let (at, has) = unsafe { (seconds(self.item.currentTime()), self.player.rate()) };
        let plays = self.seek.is_none() && self.plays() == Some(true);
        let was = std::mem::replace(&mut self.was, plays.then_some(at));

        // Told so before it has moved, AVFoundation now and then says that it plays and stands
        // still for good.
        if has != rate && plays && was.is_some_and(|was| at > was) {
            // SAFETY: this is the main thread, and the rate is not zero.
            unsafe { self.player.setRate(rate) };
        }
    }

    pub fn pause(&self) {
        // SAFETY: this is the main thread.
        unsafe { self.player.pause() };
    }

    /// Whether it plays, or nothing while it is to and waits.
    pub fn plays(&self) -> Option<bool> {
        // SAFETY: this is the main thread.
        match unsafe { self.player.timeControlStatus() } {
            AVPlayerTimeControlStatus::Playing => Some(true),
            AVPlayerTimeControlStatus::Paused => Some(false),
            _ => None,
        }
    }

    /// Whether it has come to its end, or why it broke off, once.
    pub fn outcome(&self) -> Option<Result<(), Failure>> {
        self.outcome.take()
    }

    pub fn duration(&self) -> f64 {
        // SAFETY: this is the main thread.
        seconds(unsafe { self.item.duration() })
    }

    /// Where it is, or is on its way to: until it is there the system says where it was.
    pub fn position(&self) -> f64 {
        let asked = self.next.or(self.seek.as_ref().map(|(to, _)| *to));

        // SAFETY: this is the main thread.
        asked.unwrap_or_else(|| seconds(unsafe { self.item.currentTime() }))
    }

    /// How far it is loaded without a gap from where it is.
    pub fn buffered(&self) -> f64 {
        let position = self.position();
        // SAFETY: this is the main thread, and the values are the ranges the system made.
        let ranges = unsafe { self.item.loadedTimeRanges() };

        ranges
            .iter()
            .filter_map(|range| {
                // SAFETY: as above.
                let range = unsafe { range.CMTimeRangeValue() };
                let start = seconds(range.start);

                (start <= position).then_some(start + seconds(range.duration))
            })
            .fold(position, f64::max)
    }

    /// Goes to a place, exactly. While it is on its way to one, it goes on to the last asked for
    /// and to none between: the system drops a seek for the next, and a slider that is dragged
    /// would show nothing until it is let go.
    pub fn seek(&mut self, to: f64) {
        self.outcome.take();

        if self.seek.is_some() {
            self.next = Some(to);
            return;
        }

        let there = Arc::new(AtomicBool::new(false));
        let done = there.clone();
        let block = RcBlock::new(move |_: Bool| done.store(true, Ordering::Release));

        self.seek = Some((to, there));

        // SAFETY: this is the main thread, and what the block has may go to any.
        unsafe {
            self.player
                .seekToTime_toleranceBefore_toleranceAfter_completionHandler(
                    time(to),
                    time(0.),
                    time(0.),
                    &block,
                );
        }
    }

    pub fn seeking(&self) -> bool {
        self.seek.is_some()
    }

    /// Whether it has come to where it was to go since this was last asked.
    pub fn arrived(&mut self) -> bool {
        let there = |(_, there): &mut (f64, Arc<AtomicBool>)| there.load(Ordering::Acquire);
        let arrived = self.seek.take_if(there).is_some();

        if arrived && let Some(to) = self.next.take() {
            self.seek(to);
        }

        arrived
    }

    /// The frame that shows now, this big and upright, in BGRA. Nothing if it is the one that was
    /// last given, unless it is asked for `again`.
    pub fn frame(&mut self, (width, height): (u32, u32), again: bool) -> Option<Vec<u8>> {
        let (output, upright) = self.output.as_ref()?;
        // SAFETY: this is the main thread, and nobody wants the time it is shown at.
        let buffer = unsafe {
            let now = self.item.currentTime();

            if !again && !output.hasNewPixelBufferForItemTime(now) {
                return None;
            }

            output.copyPixelBufferForItemTime_itemTimeForDisplay(now, null_mut())?
        };
        let (width, height) = (width as usize, height as usize);
        let lies = upright.a.round() == 0.;
        let size = if lies {
            (height, width)
        } else {
            (width, height)
        };

        if self.scaler.is_none() {
            let mut made = null_mut();

            // SAFETY: what it makes is ours to let go of.
            self.scaler = unsafe {
                VTPixelTransferSessionCreate(null(), &mut made);
                NonNull::new(made).map(|made| CFRetained::from_raw(made))
            };
        }

        let mut pixels = vec![0_u8; width * height * 4];
        let mut made = null_mut();
        // SAFETY: the buffer is let go of before the pixels it writes to are, and they are as many
        // as it is told.
        let done = unsafe {
            CVPixelBufferCreateWithBytes(
                None,
                size.0,
                size.1,
                kCVPixelFormatType_32BGRA,
                NonNull::new(pixels.as_mut_ptr().cast())?,
                size.0 * 4,
                None,
                null_mut(),
                None,
                NonNull::from(&mut made),
            );

            let picture = CFRetained::from_raw(NonNull::new(made)?);

            VTPixelTransferSessionTransferImage(self.scaler.as_ref()?, &buffer, &picture)
        };

        if done != 0 {
            return None;
        }

        let straight = upright.a.round() == 1. && upright.d.round() == 1.;

        Some(if straight {
            pixels
        } else {
            turn(&pixels, size, *upright)
        })
    }
}

impl Drop for Player {
    /// Others may hold on to it for a moment, AVFoundation's own threads among them, and it is not
    /// to be heard for that long.
    fn drop(&mut self) {
        // SAFETY: this is the main thread, and the observers are what the center gave.
        unsafe {
            for observer in &self.observers {
                let observer: &AnyObject = observer.as_ref();

                NSNotificationCenter::defaultCenter().removeObserver(observer);
            }

            self.player.pause();
            self.player.replaceCurrentItemWithPlayerItem(None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_turned_by_quarters_and_mirrored() {
        // 1 2 3
        // 4 5 6
        let from: Vec<u8> = (1..=6).flat_map(|pixel| [pixel; 4]).collect();
        let turned = |a, b, c, d| -> Vec<u8> {
            let by = CGAffineTransform {
                a,
                b,
                c,
                d,
                tx: 0.,
                ty: 0.,
            };

            (turn(&from, (3, 2), by).chunks(4).map(|pixel| pixel[0])).collect()
        };

        assert_eq!(turned(1., 0., 0., 1.), [1, 2, 3, 4, 5, 6]);
        // Clockwise, as a phone held upright records.
        assert_eq!(turned(0., 1., -1., 0.), [4, 1, 5, 2, 6, 3]);
        assert_eq!(turned(0., -1., 1., 0.), [3, 6, 2, 5, 1, 4]);
        assert_eq!(turned(-1., 0., 0., -1.), [6, 5, 4, 3, 2, 1]);
        assert_eq!(turned(-1., 0., 0., 1.), [3, 2, 1, 6, 5, 4]);
    }

    #[test]
    fn a_turn_is_by_quarters_whatever_the_file_says() {
        let of = |a, b, c, d| {
            let by = quarters(CGAffineTransform {
                a,
                b,
                c,
                d,
                tx: 9.,
                ty: 9.,
            });

            [by.a, by.b, by.c, by.d]
        };
        let straight = [1., 0., 0., 1.];

        assert_eq!(of(2., 0., 0., 0.25), straight);
        assert_eq!(of(-3., 0., 0., 1.), [-1., 0., 0., 1.]);
        assert_eq!(of(0.0001, 0.25, -2., 0.), [0., 1., -1., 0.]);
        // By 45 degrees, by 120, and by what is no turn.
        assert_eq!(of(0.7, 0.7, -0.7, 0.7), straight);
        assert_eq!(of(-0.5, 0.866, -0.866, -0.5), straight);
        assert_eq!(of(0., 0., 0., 0.), straight);
        assert_eq!(of(1., 0., 0., 0.), straight);
    }

    #[test]
    fn what_the_system_refuses_to_fetch_is_not_a_damaged_file() {
        // SAFETY: it is a constant of the system's.
        let ours = unsafe { AVFoundationErrorDomain }.unwrap();
        let code = |error: AVError, remote| {
            // SAFETY: there is nothing in it that could be of a wrong type.
            let error = unsafe {
                NSError::initWithDomain_code_userInfo(NSError::alloc(), ours, error.0, None)
            };

            Failure::of(Some(&error), remote).code
        };

        assert_eq!(code(AVError::Unknown, true), "network");
        assert_eq!(code(AVError::Unknown, false), "decode");
        assert_eq!(code(AVError::FileFailedToParse, true), "decode");
    }
}
