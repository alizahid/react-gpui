//! Runs a React app, bundled to one JavaScript file, on GPUI.
//!
//! JavaScript runs in Hermes on GPUI's main thread. React keeps its tree; the reconciler sends
//! each commit to [`tree::State`] as plain data, and [`view::RootView`] turns that into GPUI
//! elements on every frame. No JavaScript runs during layout or paint.

#[cfg(feature = "fetch")]
mod fetch;
mod host;
mod menu;
mod style;
mod tree;
mod view;

use gpui::App;

/// Runs the app until it quits. `name` is the file name shown in errors and stack traces.
pub fn run(source: &str, name: &str) {
    let (source, name) = (source.to_owned(), name.to_owned());

    gpui_platform::application().run(move |cx: &mut App| match host::Host::new() {
        Ok(host) => {
            cx.set_global(host::HostHandle(host.clone()));
            menu::init(cx);
            host.eval(cx, &source, &name);
            cx.activate(true);
        }
        Err(error) => {
            eprintln!("could not start the JavaScript engine: {error}");
            cx.quit();
        }
    });
}
