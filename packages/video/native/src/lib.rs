//! The Rust half of `@react-gpui/video`: a video that is drawn by GPUI as an image is, one frame
//! after the other, so that it is clipped, rounded and faded as anything else.
//!
//! It is Apple's own player that plays it, so for now it is on macOS only.

mod element;
#[cfg(target_os = "macos")]
mod player;
#[cfg(target_os = "macos")]
mod stage;
#[cfg(target_os = "macos")]
mod turn;
#[cfg(target_os = "macos")]
mod video;

use react_gpui::{Context, Module};

/// Why a video does not play: one of `VideoErrorCode`, and the system's own words.
pub(crate) struct Failure {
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

    fn send(self, node: react_gpui::Node, cx: &mut react_gpui::gpui::App) {
        let Self { code, message } = self;

        node.send(
            "error",
            react_gpui::json!({ "code": code, "message": message }),
            cx,
        );
    }
}

#[cfg(target_os = "macos")]
pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(video::Videos::new(&context.root))
}

/// What there is on a system it does not play on: the poster, and an error for each `src`.
#[cfg(not(target_os = "macos"))]
struct Posters;

#[cfg(not(target_os = "macos"))]
impl Module for Posters {
    fn name(&self) -> &'static str {
        "video"
    }

    fn elements(&self) -> &'static [(&'static str, react_gpui::Draw)] {
        &[("video", |node, window, cx| {
            let told = node.keep(cx, |_| std::rc::Rc::new(std::cell::RefCell::default()));
            let src = node.prop("src", cx);

            if told.replace(src.clone()) != src {
                Failure::new("unsupported", "video plays on macOS only, for now").send(node, cx);
            }

            let poster = element::poster(node, window, cx);

            element::draw(node, poster, None, |_, _, _| {}, window, cx)
        })]
    }

    /// All that is asked of one that does not play is done.
    fn call(&mut self, _: &str, _: react_gpui::Json) -> Result<react_gpui::Json, String> {
        Ok(react_gpui::Json::Null)
    }
}

#[cfg(not(target_os = "macos"))]
pub fn module(_: &Context) -> Box<dyn Module> {
    Box::new(Posters)
}
