//! gpui-base's components, each drawn from a node of React's tree: it has the behaviour, and the
//! app the look.

mod button;
mod input;

use react_gpui::{
    Context, Draw, Module,
    gpui::{App, KeyBinding, NoAction},
};

struct Ui;

impl Module for Ui {
    fn name(&self) -> &'static str {
        "ui"
    }

    fn elements(&self) -> &'static [(&'static str, Draw)] {
        &[
            ("button", button::button),
            ("input", input::input),
            ("textarea", input::textarea),
        ]
    }

    fn start(&mut self, cx: &mut App) {
        gpui_base::init(cx);

        // gpui-base indents with these in a text of many lines. Tab is to go to the next field, as
        // in a browser, and the others are the app's.
        let [less, more] = if cfg!(target_os = "macos") {
            ["cmd-[", "cmd-]"]
        } else {
            ["ctrl-[", "ctrl-]"]
        };

        cx.bind_keys(
            ["tab", "shift-tab", less, more]
                .map(|key| KeyBinding::new(key, NoAction, Some(input::MANY))),
        );
    }
}

pub fn module(_: &Context) -> Box<dyn Module> {
    Box::new(Ui)
}
