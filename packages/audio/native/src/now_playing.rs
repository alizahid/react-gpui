//! What the system shows as playing now, in Control Center and beside the clock, and the media keys.
//! There is one of it for the whole app, and it is a player's from when it starts a track that has
//! a title.

use std::ptr::NonNull;

use async_channel::Sender;
use block2::RcBlock;
use objc2::{
    AnyThread,
    rc::Retained,
    runtime::{AnyObject, ProtocolObject},
};
use objc2_app_kit::NSImage;
use objc2_foundation::{
    NSCopying, NSData, NSDictionary, NSMutableDictionary, NSNumber, NSString, NSURL,
};
use objc2_media_player::{
    MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyAlbumTitle,
    MPMediaItemPropertyArtist, MPMediaItemPropertyArtwork, MPMediaItemPropertyPlaybackDuration,
    MPMediaItemPropertyTitle, MPNowPlayingInfoCenter, MPNowPlayingInfoPropertyElapsedPlaybackTime,
    MPNowPlayingInfoPropertyPlaybackRate, MPNowPlayingPlaybackState, MPRemoteCommand,
    MPRemoteCommandCenter, MPRemoteCommandEvent, MPRemoteCommandHandlerStatus,
};
use react_gpui::{Json, json};

use crate::player::{Player, remote};

type Info = NSDictionary<NSString, AnyObject>;

pub struct NowPlaying {
    /// The player it is of.
    pub id: u64,
    /// The track, as JavaScript has it.
    track: Json,
    artwork: Option<Retained<MPMediaItemArtwork>>,
    /// How long the track is and how fast it goes, as the system was last told.
    shown: Option<[f64; 2]>,
    /// Each with what it is listened to by.
    commands: Vec<(Retained<MPRemoteCommand>, Retained<AnyObject>)>,
    next: Retained<MPRemoteCommand>,
}

impl NowPlaying {
    /// Takes the media keys. What is asked with them goes to `asked`, as an event of the player's.
    pub fn new(id: u64, asked: &Sender<Json>) -> Self {
        // SAFETY: the app is on the main thread, with an application of the system's.
        let center = unsafe { MPRemoteCommandCenter::sharedCommandCenter() };
        // SAFETY: as above.
        let (next, seek) = unsafe {
            (
                center.nextTrackCommand(),
                center.changePlaybackPositionCommand(),
            )
        };
        // SAFETY: as above.
        let commands = unsafe {
            [
                ("play", center.playCommand()),
                ("pause", center.pauseCommand()),
                ("toggle", center.togglePlayPauseCommand()),
                ("next", next.clone()),
                ("previous", center.previousTrackCommand()),
                ("seek", Retained::into_super(seek)),
            ]
        };
        let commands = commands
            .into_iter()
            .map(|(name, command)| {
                let asked = asked.clone();
                let handler = RcBlock::new(move |event: NonNull<MPRemoteCommandEvent>| {
                    // SAFETY: the event is there for as long as this is called with it.
                    let event = unsafe { event.as_ref() };
                    let position = event
                        .downcast_ref::<MPChangePlaybackPositionCommandEvent>()
                        // SAFETY: as above.
                        .map(|event| unsafe { event.positionTime() });
                    let sent = asked.try_send(json!({
                        "type": "command",
                        "id": id,
                        "command": name,
                        "position": position,
                    }));

                    if sent.is_ok() {
                        MPRemoteCommandHandlerStatus::Success
                    } else {
                        MPRemoteCommandHandlerStatus::CommandFailed
                    }
                });
                // SAFETY: the block may be called on any thread, and what it has may go to any.
                let target = unsafe { command.addTargetWithHandler(&handler) };

                (command, target)
            })
            .collect();

        Self {
            id,
            track: Json::Null,
            artwork: None,
            shown: None,
            commands,
            next,
        }
    }

    /// Takes a track, as JavaScript has it. Gives the picture that is to be loaded for it.
    pub fn track(&mut self, track: &Json, next: bool) -> Option<String> {
        let artwork = |track: &Json| track["artwork"].as_str().map(str::to_owned);
        let wanted = artwork(track);
        let changed = wanted != artwork(&self.track);

        if changed {
            self.artwork = None;
        }

        self.track = track.clone();
        self.shown = None;
        // SAFETY: as in `new`.
        unsafe { self.next.setEnabled(next) };

        wanted.filter(|_| changed)
    }

    /// Whether this is still the picture of the track.
    pub fn pictures(&self, artwork: &str) -> bool {
        self.track["artwork"] == artwork
    }

    /// Tells the system how the player is, if that is not what it has. It counts on by itself while
    /// a track plays.
    pub fn show(&mut self, player: &Player) {
        let [position, duration, rate] = player.now();

        if self.shown == Some([duration, rate]) {
            return;
        }

        self.shown = Some([duration, rate]);

        let info = info(
            &self.track,
            [position, duration, rate],
            self.artwork.as_deref(),
        );

        // SAFETY: as in `new`, and each value is of the kind that its key is for.
        unsafe {
            let center = MPNowPlayingInfoCenter::defaultCenter();

            center.setNowPlayingInfo(Some(&info));
            center.setPlaybackState(if player.playing() {
                MPNowPlayingPlaybackState::Playing
            } else {
                MPNowPlayingPlaybackState::Paused
            });
        }
    }

    /// Has the system told all of it again, now that there is a picture.
    pub fn picture(&mut self, artwork: Retained<MPMediaItemArtwork>) {
        self.artwork = Some(artwork);
        self.shown = None;
    }
}

impl Drop for NowPlaying {
    fn drop(&mut self) {
        // SAFETY: as in `new`, and each target is what its command gave.
        unsafe {
            for (command, target) in &self.commands {
                command.removeTarget(Some(target));
            }

            let center = MPNowPlayingInfoCenter::defaultCenter();

            center.setNowPlayingInfo(None);
            center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
        }
    }
}

fn info(
    track: &Json,
    [position, duration, rate]: [f64; 3],
    artwork: Option<&MPMediaItemArtwork>,
) -> Retained<Info> {
    let info = NSMutableDictionary::<NSString, AnyObject>::new();
    let set = |key: &NSString, value: &AnyObject| {
        // SAFETY: a string is a key that can be copied.
        unsafe {
            info.setObject_forKey(value, ProtocolObject::<dyn NSCopying>::from_ref(key));
        }
    };

    // SAFETY: the keys are constants of the system's.
    unsafe {
        for (key, name) in [
            (MPMediaItemPropertyTitle, "title"),
            (MPMediaItemPropertyArtist, "artist"),
            (MPMediaItemPropertyAlbumTitle, "album"),
        ] {
            if let Some(text) = track[name].as_str() {
                set(key, &NSString::from_str(text));
            }
        }

        for (key, number) in [
            (MPNowPlayingInfoPropertyElapsedPlaybackTime, position),
            (MPMediaItemPropertyPlaybackDuration, duration),
            (MPNowPlayingInfoPropertyPlaybackRate, rate),
        ] {
            set(key, &NSNumber::new_f64(number));
        }

        if let Some(artwork) = artwork {
            set(MPMediaItemPropertyArtwork, artwork);
        }
    }

    Retained::into_super(info)
}

/// The bytes of a picture, from a file or a URL. It takes as long as it takes, so it is not for
/// the main thread.
pub fn fetch(root: &std::path::Path, src: &str) -> Option<Vec<u8>> {
    if !remote(src) {
        return std::fs::read(root.join(src)).ok();
    }

    objc2::rc::autoreleasepool(|_| {
        let url = NSURL::URLWithString(&NSString::from_str(src))?;

        Some(NSData::dataWithContentsOfURL(&url)?.to_vec())
    })
}

/// The picture as the system takes it, if it is one.
pub fn artwork(bytes: Vec<u8>) -> Option<Retained<MPMediaItemArtwork>> {
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::from_vec(bytes))?;
    let size = image.size();
    let give = RcBlock::new(move |_| {
        // SAFETY: an image that is there is not at null.
        unsafe { NonNull::new_unchecked(Retained::autorelease_ptr(image.clone())) }
    });

    // SAFETY: the block gives an image that is there.
    Some(unsafe {
        MPMediaItemArtwork::initWithBoundsSize_requestHandler(
            MPMediaItemArtwork::alloc(),
            size,
            &give,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // What is shown is made and not shown: that is the computer's, and somebody may be using it.
    #[test]
    fn a_track_is_written_as_the_system_reads_it() {
        // One red pixel, as a BMP.
        let mut picture = b"BM\x3a\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0".to_vec();

        picture.extend(b"\x01\0\0\0\x01\0\0\0\x01\0\x18\0");
        picture.resize(54, 0);
        picture.extend([0, 0, 255, 0]);

        let artwork = artwork(picture).unwrap();
        let track = json!({ "title": "Song", "artist": "Band", "src": "a.mp3" });
        let info = info(&track, [1., 60., 2.], Some(&artwork));

        assert!(super::artwork(b"not a picture".to_vec()).is_none());
        assert_eq!(info.count(), 6);

        // SAFETY: the keys are constants of the system's.
        let (title, duration, picture) = unsafe {
            (
                info.objectForKey(MPMediaItemPropertyTitle),
                info.objectForKey(MPMediaItemPropertyPlaybackDuration),
                artwork.imageWithSize(artwork.bounds().size),
            )
        };

        assert_eq!(
            title.unwrap().downcast::<NSString>().unwrap().to_string(),
            "Song"
        );
        assert_eq!(
            duration.unwrap().downcast::<NSNumber>().unwrap().as_f64(),
            60.
        );
        assert!(picture.is_some());
    }
}
