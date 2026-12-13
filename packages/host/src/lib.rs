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

use gpui::{App, ImageSource};

use crate::host::{Host, HostHandle};

/// Runs the bundle at `path` until the app quits. In `dev` mode every line on standard input
/// reloads the bundle, and the app quits when the input closes.
pub fn run(path: &str, dev: bool) {
    let path = path.to_owned();

    gpui_platform::application().run(move |cx: &mut App| {
        if let Err(error) = load(cx, &path) {
            eprintln!("{error}");
            std::process::exit(1);
        }

        cx.activate(true);

        if dev {
            follow(cx, path);
        }
    });
}

/// Starts the bundle in a new JavaScript engine. When one is already running this is a reload:
/// the old engine and everything it held is dropped, and the windows that are open are handed
/// to the new app, which starts from scratch. Nothing changes if the bundle cannot be read.
fn load(cx: &mut App, path: &str) -> Result<(), String> {
    let source =
        std::fs::read_to_string(path).map_err(|error| format!("could not read {path}: {error}"))?;
    let host =
        Host::new().map_err(|error| format!("could not start the JavaScript engine: {error}"))?;
    let previous = cx.try_global::<HostHandle>().map(|previous| {
        let mut previous = previous.0.state.borrow_mut();
        let mut windows: Vec<_> = previous.windows.drain().collect();
        let mut spare = std::mem::take(&mut previous.spare);
        let images: Vec<_> = previous
            .nodes
            .values()
            .filter(|node| node.kind == "image")
            .map(|node| previous.image(node))
            .collect();

        // Ids count up, so this is the order the windows were opened in.
        windows.sort_by_key(|&(id, _)| id);
        spare.extend(windows.into_iter().map(|(_, window)| window));
        (spare, images)
    });
    let reload = previous.is_some();
    let (spare, images) = previous.unwrap_or_default();

    // GPUI keeps every image it has loaded. The ones on screen are dropped, so that an image
    // that changed on disk is read again.
    for image in images {
        ImageSource::from(image).remove_asset(cx);
    }

    {
        let mut state = host.state.borrow_mut();

        // Relative paths, such as an image's, are looked up beside the bundle.
        state.assets = std::path::absolute(path)
            .ok()
            .and_then(|bundle| Some(bundle.parent()?.join("assets")))
            .unwrap_or_default();
        state.spare = spare;
    }

    cx.set_global(HostHandle(host.clone()));

    if reload {
        menu::update(cx);
    } else {
        menu::init(cx);
    }

    host.eval(cx, &source, path);

    Ok(())
}

/// Reloads the bundle for every line that arrives on standard input, and quits when it closes.
fn follow(cx: &mut App, path: String) {
    cx.spawn(async move |cx| {
        loop {
            // ponytail: the blocking read keeps one background thread for as long as the app runs.
            let read = cx
                .background_executor()
                .spawn(async { std::io::stdin().read_line(&mut String::new()).unwrap_or(0) })
                .await;

            if read == 0 {
                return cx.update(|cx| cx.quit());
            }

            cx.update(|cx| {
                if let Err(error) = load(cx, &path) {
                    eprintln!("{error}");
                }
            });
        }
    })
    .detach();
}
