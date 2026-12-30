//! Short sounds, each played once and forgotten, on a thread of their own: starting the output
//! device takes a while, and the first sound would hold up the window.

use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    sync::mpsc::{Receiver, Sender, channel},
    thread,
};

use objc2::{AnyThread, rc::Retained};
use objc2_avf_audio::AVAudioPlayer;
use objc2_foundation::NSData;

/// How many times over one file plays at a time. One more, and the oldest stops.
const VOICES: usize = 8;

/// A file and its volume. The thread is there from the first one, and goes when this does.
pub struct Sounds {
    root: PathBuf,
    thread: Option<Sender<(String, f32)>>,
}

impl Sounds {
    pub fn new(root: PathBuf) -> Self {
        Self { root, thread: None }
    }

    pub fn play(&mut self, src: &str, volume: f32) {
        let thread = self.thread.get_or_insert_with(|| {
            let (thread, asked) = channel();
            let root = self.root.clone();

            thread::spawn(move || run(root, &asked));
            thread
        });

        // It is only gone if it panicked, and a sound is not worth more than its silence.
        let _ = thread.send((src.to_owned(), volume));
    }
}

fn run(root: PathBuf, asked: &Receiver<(String, f32)>) {
    let mut playing = Playing::new(root);

    // Until the module is gone, as the app is when it reloads. What still plays then stops.
    while let Ok((src, volume)) = asked.recv() {
        objc2::rc::autoreleasepool(|_| {
            if let Err(error) = playing.play(&src, volume)
                && playing.failed.insert(src.clone())
            {
                eprintln!("[audio] could not play {src}: {error}");
            }
        });
    }
}

struct Playing {
    root: PathBuf,
    voices: HashMap<String, VecDeque<Retained<AVAudioPlayer>>>,
    /// The files there has been a word about.
    failed: HashSet<String>,
}

impl Playing {
    fn new(root: PathBuf) -> Self {
        Self {
            root,
            voices: HashMap::new(),
            failed: HashSet::new(),
        }
    }

    fn play(&mut self, src: &str, volume: f32) -> Result<(), String> {
        // SAFETY: the players are this thread's alone, from here to its end.
        self.voices.retain(|_, voices| {
            voices.retain(|voice| unsafe { voice.isPlaying() });
            !voices.is_empty()
        });

        if src.starts_with("http://") || src.starts_with("https://") {
            return Err("playSound plays files, and not what is at a URL".to_owned());
        }

        // Each time, as the app may have written another sound to it.
        let bytes = std::fs::read(self.root.join(src)).map_err(|error| error.to_string())?;
        // SAFETY: as above.
        let voice = unsafe {
            AVAudioPlayer::initWithData_error(AVAudioPlayer::alloc(), &NSData::from_vec(bytes))
        }
        .map_err(|error| error.localizedDescription().to_string())?;
        let voices = self.voices.entry(src.to_owned()).or_default();

        if voices.len() == VOICES
            && let Some(oldest) = voices.pop_front()
        {
            // SAFETY: as above.
            unsafe { oldest.stop() };
        }

        // SAFETY: as above.
        unsafe {
            voice.setVolume(volume);

            if !voice.play() {
                return Err("there is nothing to play it on".to_owned());
            }
        }

        voices.push_back(voice);
        Ok(())
    }
}

impl Drop for Playing {
    fn drop(&mut self) {
        for voice in self.voices.values().flatten() {
            // SAFETY: this is the thread they were made on, as it ends.
            unsafe { voice.stop() };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder with a second of silence in it, as `silence.wav`, and what is not a sound.
    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("react-gpui-{name}-{}", std::process::id()));
        let mut wav = b"RIFF\x64\x1f\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\x40\x1f\0\0".to_vec();

        wav.resize(44 + 8000, 0x80);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("silence.wav"), wav).unwrap();
        std::fs::write(folder.join("broken.wav"), "not a sound").unwrap();
        folder
    }

    #[test]
    fn a_file_overlaps_itself_until_the_oldest_stops() {
        let folder = folder("voices");
        let mut playing = Playing::new(folder.clone());

        playing.play("silence.wav", 0.).unwrap();

        let oldest = playing.voices["silence.wav"][0].clone();

        for _ in 1..VOICES {
            playing.play("silence.wav", 0.).unwrap();
        }

        assert_eq!(playing.voices["silence.wav"].len(), VOICES);
        assert!(unsafe { oldest.isPlaying() });
        playing.play("silence.wav", 0.).unwrap();
        assert_eq!(playing.voices["silence.wav"].len(), VOICES);
        assert!(!unsafe { oldest.isPlaying() });

        // The ones that are done are let go of by the next, of whatever file.
        let newest = playing.voices["silence.wav"][VOICES - 1].clone();

        std::thread::sleep(std::time::Duration::from_millis(1500));
        assert!(!unsafe { newest.isPlaying() });
        std::fs::copy(folder.join("silence.wav"), folder.join("other.wav")).unwrap();
        playing.play("other.wav", 0.).unwrap();
        assert_eq!(playing.voices.len(), 1);

        // What is in the file now is what plays, and not what was. Half of it is left.
        let wav = std::fs::read(folder.join("silence.wav")).unwrap();

        playing.play("silence.wav", 0.).unwrap();
        std::fs::write(folder.join("silence.wav"), &wav[..44 + 4000]).unwrap();
        playing.play("silence.wav", 0.).unwrap();
        std::fs::remove_dir_all(&folder).unwrap();

        let voices = &playing.voices["silence.wav"];

        assert!(unsafe { voices[1].duration() < voices[0].duration() });

        let last = voices[1].clone();

        drop(playing);
        assert!(!unsafe { last.isPlaying() });
    }

    #[test]
    fn what_cannot_be_played_is_said_and_no_more() {
        let folder = folder("broken");
        let mut playing = Playing::new(folder.clone());

        for src in ["missing.wav", "broken.wav", "https://react-gpui.dev/a.wav"] {
            assert!(playing.play(src, 0.).is_err(), "{src}");
        }

        // From the outside, where nothing comes back: the thread says it, and goes on.
        let mut sounds = Sounds::new(folder.clone());

        assert!(sounds.thread.is_none());
        sounds.play("missing.wav", 0.);
        sounds.play("missing.wav", 0.);
        sounds.play("silence.wav", 0.);
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(sounds.thread.unwrap().send((String::new(), 0.)).is_ok());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
