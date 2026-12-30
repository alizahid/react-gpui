//! The Rust half of `@react-gpui/audio`: short sounds, players of tracks, and what the system shows
//! as playing now. Which track comes when is known to its JavaScript half, which has the queue.
//!
//! It is Apple's own players that play, so for now it is on macOS only.

#[cfg(target_os = "macos")]
mod now_playing;
#[cfg(target_os = "macos")]
mod player;
#[cfg(target_os = "macos")]
mod players;
#[cfg(target_os = "macos")]
mod sounds;

use react_gpui::{Context, Module};

#[cfg(target_os = "macos")]
pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(players::Audio::new(&context.root))
}

/// What there is on a system it does not play on: a word about it, once.
#[cfg(not(target_os = "macos"))]
struct Silent(bool);

#[cfg(not(target_os = "macos"))]
impl Module for Silent {
    fn name(&self) -> &'static str {
        "audio"
    }

    fn call(&mut self, method: &str, _: react_gpui::Json) -> Result<react_gpui::Json, String> {
        match method {
            "sound" => {
                if !std::mem::replace(&mut self.0, true) {
                    eprintln!("[audio] playSound plays on macOS only, for now");
                }

                Ok(react_gpui::Json::Null)
            }
            "position" => Ok(react_gpui::Json::Null),
            _ => Err("audio plays on macOS only, for now".to_owned()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn module(_: &Context) -> Box<dyn Module> {
    Box::new(Silent(false))
}
