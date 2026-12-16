use gpui::{
    App, Bounds, Context, TitlebarOptions, Window, WindowBounds, WindowOptions, div, prelude::*,
    px, rgb, size,
};

struct Hello;

impl Render for Hello {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            // Both, since GPUI's own are black text on a window that may be dark.
            .bg(rgb(0xffffff))
            .text_color(rgb(0x000000))
            .child("Hello, world!")
    }
}

fn main() {
    gpui_platform::application().run(|cx: &mut App| {
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
                None,
                size(px(600.), px(400.)),
                cx,
            ))),
            titlebar: Some(TitlebarOptions {
                title: Some("Hello".into()),
                ..Default::default()
            }),
            ..Default::default()
        };

        cx.open_window(options, |_, cx| cx.new(|_| Hello))
            .detach_and_log_err(cx);
        cx.activate(true);
    });
}
