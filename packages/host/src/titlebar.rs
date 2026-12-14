//! What an app that draws its own title bar needs to know about the system's part of it.

use gpui::Window;
use serde_json::Value as Json;

/// Where the window's close, minimize and zoom buttons are over its content, as one box around
/// the three, for an app to keep clear of. Nothing where there are none: on other systems, in a
/// window with the system's title bar, which is not over the content, and in full screen.
///
/// `placed` is where the app has asked for them, which is then where they are. They are not
/// asked: as a window is resized macOS puts them back where it would have them, GPUI moves them
/// again, and what this found in between would be wrong until something else was reported.
#[cfg(target_os = "macos")]
pub fn traffic_lights(window: &Window, placed: Option<&Json>) -> Json {
    use objc2_app_kit::{NSView, NSWindowButton, NSWindowStyleMask};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use serde_json::json;

    let measure = || {
        let handle = HasWindowHandle::window_handle(window).ok()?;
        let RawWindowHandle::AppKit(handle) = handle.as_raw() else {
            return None;
        };
        // SAFETY: this is the view GPUI draws the window in, which is there for as long as the
        // window is, and GPUI only has a window on the main thread, where AppKit is used.
        let view: &NSView = unsafe { handle.ns_view.cast().as_ref() };
        let native = view.window()?;
        let over = native
            .styleMask()
            .contains(NSWindowStyleMask::FullSizeContentView);

        if !over || window.is_fullscreen() {
            return None;
        }

        // In the window's own space, which is the content's, but for its `y` going up.
        let place = |button| {
            let button = native.standardWindowButton(button)?;

            (!button.isHidden()).then(|| button.convertRect_toView(button.bounds(), None))
        };
        let (close, zoom) = (
            place(NSWindowButton::CloseButton)?,
            place(NSWindowButton::ZoomButton)?,
        );
        let top = view.frame().size.height - (close.origin.y + close.size.height);
        let at = |axis: &str, found: f64| {
            placed
                .and_then(|at| at.get(axis)?.as_f64())
                .unwrap_or(found)
        };

        Some(json!({
            "x": at("x", close.origin.x),
            "y": at("y", top),
            "width": zoom.origin.x + zoom.size.width - close.origin.x,
            "height": close.size.height,
        }))
    };

    measure().unwrap_or(Json::Null)
}

#[cfg(not(target_os = "macos"))]
pub fn traffic_lights(_: &Window, _: Option<&Json>) -> Json {
    Json::Null
}
