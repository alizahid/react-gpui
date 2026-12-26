//! Runs a React app, bundled to one JavaScript file, on GPUI.
//!
//! JavaScript runs in Hermes on GPUI's main thread. React keeps its tree; the reconciler sends
//! each commit to [`tree::State`] as plain data, and [`view::RootView`] turns that into GPUI
//! elements on every frame. No JavaScript runs during layout or paint.

mod a11y;
mod element;
#[cfg(any(test, feature = "harness"))]
pub mod harness;
mod host;
mod icon;
mod images;
mod locale;
mod menu;
mod rows;
mod scroll;
mod style;
mod text;
mod titlebar;
mod tree;
mod view;

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

// A module names GPUI's types through this, so that they are the host's own.
pub use gpui;
use gpui::{App, Global};
pub use serde_json::{Value as Json, json};

/// What the Edit menu and its shortcuts send to whatever has the keyboard. An item is greyed out
/// while nothing there takes its action.
pub mod edit {
    pub use crate::menu::{Copy, Cut, Paste, Redo, SelectAll, Undo};
}
use crate::host::{Host, HostHandle};
pub use crate::{
    element::{Draw, Node, Scrolled},
    host::{Events, Reply},
    style::background,
};

/// The Rust half of a package: what its JavaScript half calls into. Its crate has a
/// `pub fn module() -> Box<dyn Module>`, and `react-gpui` builds each app a host with the
/// modules of the packages the app depends on.
///
/// A module has what it is called with, one way or the other, and need not have both.
///
/// ponytail: a module is not told which window a call came from. Send the window's id with
/// the call when a package needs to put something on it.
pub trait Module {
    /// What its JavaScript half asks for it by: `native("storage")`.
    fn name(&self) -> &'static str;

    /// A call from JavaScript that is answered at once, `native("storage").call(method,
    /// payload)`, and what that returns. An `Err` is thrown there, as an `Error` with this
    /// message. It runs while JavaScript does, which is why it has no GPUI context.
    fn call(&mut self, method: &str, _payload: Json) -> Result<Json, String> {
        Err(format!("{} has no {method}", self.name()))
    }

    /// A call from JavaScript that is answered later, `native("files").callAsync(method,
    /// payload)`, which is a promise there. It runs once JavaScript has returned, with GPUI's
    /// context: to open a panel, start a task, or anything else an app can do. The answer goes
    /// to `reply`, now or whenever it is known, and an `Err` rejects the promise.
    ///
    /// Left alone, it answers with what [`Module::call`] does.
    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        reply.send(cx, self.call(method, payload));
    }

    /// What it draws, each by the name of its element. JavaScript has `button` of the module
    /// `ui` by `requireNativeComponent("ui.button")`, a component whose props and children the
    /// [`Node`] has. Left alone, it draws nothing.
    fn elements(&self) -> &'static [(&'static str, Draw)] {
        &[]
    }

    /// What it does to the element every window has all that the app draws in, in each frame. What
    /// it gives a child is painted before anything of the app's, so it hears of an event first
    /// as it goes in, and last as it comes out. An action it listens to is heard wherever in the
    /// window the keyboard is, once nothing nearer has heard it. Left alone, it does nothing.
    fn root(&self) -> Option<Root> {
        None
    }

    /// What it puts in each view that drags the window by `dragWindow`, under what the app has
    /// there. It is to be `absolute`, so that it takes no room. Left alone, it puts nothing there.
    fn grip(&self) -> Option<Grip> {
        None
    }

    /// Called once, when the module is made and before the app runs, with GPUI's context: to
    /// give GPUI something for as long as the app is there, such as key bindings. A reload makes
    /// the module again, and calls this again, in the same process: the bindings have gone by
    /// then, and anything else is still there. Left alone, it does nothing.
    fn start(&mut self, _cx: &mut App) {}
}

/// Adds to the root of a window: see [`Module::root`]. No JavaScript runs during it.
pub type Root = fn(gpui::Div, &mut gpui::Window, &mut App) -> gpui::Div;

/// Makes what goes in a view that drags the window: see [`Module::grip`].
pub type Grip = fn() -> gpui::AnyElement;

/// The app a module is made for.
#[derive(Clone)]
pub struct Context {
    /// The app's name: the one in its `package.json`, with what a folder's name cannot have
    /// taken out.
    pub name: String,
    /// The folder that is the app's to keep its data in, where the system keeps such folders:
    /// `~/Library/Application Support/<name>` on macOS. It may not be there yet.
    pub data: PathBuf,
    /// The folder the app's bundle is in, which a relative path starts at.
    pub root: PathBuf,
    /// Whether `react-gpui start` runs the app, for whoever makes it, and not for its users.
    pub dev: bool,
}

impl Context {
    fn new(name: &str, dev: bool) -> Self {
        let folder = |variable: &str| std::env::var_os(variable).map(PathBuf::from);
        let home = || folder("HOME");
        let data = if cfg!(target_os = "macos") {
            home().map(|home| home.join("Library/Application Support"))
        } else if cfg!(windows) {
            folder("APPDATA")
        } else {
            folder("XDG_DATA_HOME").or_else(|| home().map(|home| home.join(".local/share")))
        };

        Self {
            name: name.to_owned(),
            // Somewhere, on a system that does not say where: what is kept there may not last.
            data: data.unwrap_or_else(std::env::temp_dir).join(name),
            // Known once the bundle is, which is when a module is made.
            root: PathBuf::new(),
            dev,
        }
    }
}

/// Makes a package's module. The app gets a new one each time it loads, so a reload starts
/// it from nothing, as it does the JavaScript.
pub type Factory = fn(&Context) -> Box<dyn Module>;

/// The app and the modules built into this host, for each load of the app to make its own.
struct Modules(Context, Vec<Factory>);

impl Global for Modules {}

/// What a host's `main` is: `react-gpui [bundle] [--dev]`, for the app of this name and
/// with the modules built into it. With no bundle it runs the one in the app it is packaged
/// in. A bundle is JavaScript, or the Hermes bytecode this host makes of it when it is run as
/// `react-gpui --compile <bundle.js> <bundle.hbc>`, which is what an app is packaged with. On
/// Windows, `react-gpui --icon <icon> <program>` gives a program its icon. The name is the one in `app.json` beside the bundle, where there is one: a host built
/// ahead of the app is not built with its name.
///
/// With `--dev` it also reads standard input: every line reloads the bundle, and the app quits
/// when the input closes. That is how `react-gpui start` drives it.
pub fn main(name: &str, modules: &[Factory]) {
    let mut arguments: Vec<String> = std::env::args().skip(1).collect();
    let dev = arguments.iter().position(|argument| argument == "--dev");

    if let Some(index) = dev {
        arguments.remove(index);
    }

    if let [flag, from, to] = arguments.as_slice()
        && flag == "--compile"
    {
        if let Err(error) = compile(from, to) {
            eprintln!("{error}");
            std::process::exit(1);
        }

        return;
    }

    #[cfg(windows)]
    if let [flag, from, to] = arguments.as_slice()
        && flag == "--icon"
    {
        if let Err(error) = icon::stamp(from, to) {
            eprintln!("{error}");
            std::process::exit(1);
        }

        return;
    }

    let path = match arguments.as_slice() {
        [path] => Some(path.clone()),
        [] => packaged(),
        _ => None,
    };
    let Some(path) = path else {
        eprintln!(
            "usage: react-gpui <bundle> [--dev]\n       react-gpui --compile <bundle.js> <bundle.hbc>"
        );
        std::process::exit(2);
    };
    let name = manifest(&path)["slug"].as_str().unwrap_or(name).to_owned();

    run(&path, dev.is_some(), &name, modules);
}

/// Writes the bundle at `from` as Hermes bytecode at `to`, which this host then starts from
/// without compiling anything. The engine that compiles it is the one that runs it, so the
/// two always agree on what bytecode is.
fn compile(from: &str, to: &str) -> Result<(), String> {
    let source =
        std::fs::read_to_string(from).map_err(|error| format!("could not read {from}: {error}"))?;
    // Stack traces name the file and not where it was: that folder is on the computer the app
    // was built on, and is nothing to whoever has the app.
    let name = Path::new(from)
        .file_name()
        .map_or(from.into(), |name| name.to_string_lossy());
    let bytecode = host::compile(&source, &name, true)?;

    std::fs::write(to, bytecode).map_err(|error| format!("could not write {to}: {error}"))
}

/// The bundle in the app this host is packaged in, if it is in one: a Mac app has it in
/// `Contents/Resources` beside `Contents/MacOS`, and a Windows app in `resources` beside the
/// program.
// ponytail: Linux needs its own here once apps are packaged for it.
fn packaged() -> Option<String> {
    let host = std::env::current_exe().ok()?;
    let bundle = if cfg!(target_os = "macos") {
        host.parent()?.parent()?.join("Resources/index.hbc")
    } else {
        host.parent()?.join("resources/index.hbc")
    };

    bundle
        .is_file()
        .then(|| bundle.to_string_lossy().into_owned())
}

/// What `app.json` beside a bundle says of the app, which `react-gpui` writes there.
fn manifest(bundle: &str) -> Json {
    std::fs::read_to_string(Path::new(bundle).with_file_name("app.json"))
        .ok()
        .and_then(|app| serde_json::from_str(&app).ok())
        .unwrap_or_default()
}

/// Runs the bundle at `path` until the app quits. In `dev` mode every line on standard input
/// reloads the bundle, and the app quits when the input closes.
pub fn run(path: &str, dev: bool, name: &str, modules: &[Factory]) {
    let path = path.to_owned();
    let modules = Modules(Context::new(name, dev), modules.to_vec());
    let app = manifest(&path);
    // Windows and Linux ask who it is that shows a notification.
    let identifier = app["identifier"].as_str().unwrap_or(name).to_owned();
    let title = app["name"].as_str().unwrap_or(name).to_owned();

    gpui_platform::application().run(move |cx: &mut App| {
        cx.on_window_closed(host::closed).detach();
        cx.set_global(modules);
        cx.set_app_identity(&identifier, &title);

        if let Err(error) = load(cx, &path) {
            eprintln!("{error}");
            std::process::exit(1);
        }

        // Before the app has finished launching, as macOS wants, so that the click on a
        // notification that started it is heard.
        cx.on_system_notification_response(|response, cx| {
            let payload = json!({
                "tag": &*response.tag,
                "actionId": response.action_id.as_deref(),
            });

            host::emit(cx, "notification", payload);
        });
        cx.activate(true);

        if dev {
            follow(cx, path);
        }
    });
}

/// The font files GPUI has been given. It keeps a font for good, so a reload adds only new ones.
#[derive(Default)]
struct Fonts(HashSet<PathBuf>);

impl Global for Fonts {}

/// Every font file in `directory` and the folders inside it.
fn fonts(directory: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();

    for entry in std::fs::read_dir(directory).into_iter().flatten().flatten() {
        let path = entry.path();
        let extension = path.extension().and_then(|extension| extension.to_str());

        if path.is_dir() {
            found.extend(fonts(&path));
        } else if extension.is_some_and(|extension| {
            ["ttf", "otf", "ttc"].contains(&extension.to_ascii_lowercase().as_str())
        }) {
            found.push(path);
        }
    }

    found
}

/// Loads the fonts in the app's assets, so `fontFamily` finds them by their family name as it
/// does a font installed on the system.
fn load_fonts(cx: &mut App, assets: &Path) {
    for path in fonts(assets) {
        if !cx.default_global::<Fonts>().0.insert(path.clone()) {
            continue;
        }

        // One at a time, so that a file that cannot be read does not take the others with it.
        if let Err(error) = add_font(cx, &path) {
            eprintln!("could not load the font {}: {error}", path.display());
        }
    }
}

/// Hands GPUI the font's bytes.
/// ponytail: GPUI takes one face from a font it is handed, so a variable font is stuck at its
/// default weight here. Register the file with the system instead, as the macOS version does.
#[cfg(not(target_os = "macos"))]
fn add_font(cx: &mut App, path: &Path) -> Result<(), String> {
    let font = std::fs::read(path).map_err(|error| error.to_string())?;

    cx.text_system()
        .add_fonts(vec![std::borrow::Cow::Owned(font)])
        .map_err(|error| error.to_string())
}

/// Tells macOS about the font file, for this process only: nothing is installed. GPUI then
/// finds it as it finds a system font, and macOS lists every named weight of a variable font,
/// which GPUI does not do for a font it is handed as bytes.
#[cfg(target_os = "macos")]
fn add_font(cx: &mut App, path: &Path) -> Result<(), String> {
    use std::{ffi::c_void, os::unix::ffi::OsStrExt};

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFURLCreateFromFileSystemRepresentation(
            allocator: *const c_void,
            path: *const u8,
            length: isize,
            is_directory: u8,
        ) -> *const c_void;
        fn CFRelease(object: *const c_void);
    }

    #[link(name = "CoreText", kind = "framework")]
    unsafe extern "C" {
        fn CTFontManagerRegisterFontsForURL(
            url: *const c_void,
            scope: u32,
            error: *mut *const c_void,
        ) -> bool;
    }

    /// `kCTFontManagerScopeProcess`: the font is there for this process, until it exits.
    const PROCESS: u32 = 1;

    let bytes = path.as_os_str().as_bytes();
    // SAFETY: the path's bytes outlive the call that copies them into the URL, the URL is
    // checked before use and released once, and no error object is asked for.
    let registered = unsafe {
        let url = CFURLCreateFromFileSystemRepresentation(
            std::ptr::null(),
            bytes.as_ptr(),
            bytes.len() as isize,
            0,
        );

        if url.is_null() {
            return Err("its path is not one macOS accepts".to_owned());
        }

        let registered = CTFontManagerRegisterFontsForURL(url, PROCESS, std::ptr::null_mut());

        CFRelease(url);
        registered
    };

    if !registered {
        return Err("macOS would not register it".to_owned());
    }

    // Adding no fonts still makes GPUI forget what it resolved, so a family it could not find
    // before, in an app that is being reloaded, is looked up again.
    cx.text_system()
        .add_fonts(Vec::new())
        .map_err(|error| error.to_string())
}

/// Starts the bundle in a new JavaScript engine. When one is already running this is a reload:
/// the old engine and everything it held is dropped, and the windows that are open are handed
/// to the new app, which starts from scratch. Nothing changes if the bundle cannot be read.
fn load(cx: &mut App, path: &str) -> Result<(), String> {
    let bundle = std::fs::read(path).map_err(|error| format!("could not read {path}: {error}"))?;
    // Relative paths, such as an image's, are looked up beside the bundle.
    let root = std::path::absolute(path)
        .ok()
        .and_then(|bundle| Some(bundle.parent()?.to_owned()))
        .unwrap_or_default();
    let Modules(context, modules) = cx.global::<Modules>();
    let context = Context {
        root: root.clone(),
        ..context.clone()
    };
    let host = Host::new(&context, modules)
        .map_err(|error| format!("could not start the JavaScript engine: {error}"))?;

    // A module that fetches gives GPUI what it fetches with as it starts: an `<Image>` whose
    // `src` is a URL is loaded with that. GPUI has the same one before and after if none did.
    let before = cx.http_client();

    // Every module binds its keys as it starts, so those of the app this replaces go first.
    cx.clear_key_bindings();
    host.start(cx);

    let offline = std::sync::Arc::ptr_eq(&before, &cx.http_client());

    let previous = cx.try_global::<HostHandle>().map(|previous| {
        let mut previous = previous.0.state.borrow_mut();
        let mut windows: Vec<_> = previous.windows.drain().collect();
        let mut spare = std::mem::take(&mut previous.spare);

        // Ids count up, so this is the order the windows were opened in.
        windows.sort_by_key(|&(id, _)| id);
        spare.extend(windows.into_iter().map(|(_, window)| window));
        spare
    });
    let reload = previous.is_some();
    let spare = previous.unwrap_or_default();

    // So that an image that changed on disk is read again.
    images::clear(cx);

    load_fonts(cx, &root.join("assets"));

    {
        let mut state = host.state.borrow_mut();

        state.root = root;
        state.offline.set(offline);
        state.spare = spare;
        // The app a reload replaced may have forced a theme; the new one starts with the system's.
        cx.set_window_appearance(None);
        state.theme = view::theme(cx.window_appearance());
    }

    cx.set_global(HostHandle(host.clone()));

    if reload {
        menu::update(cx);
    } else {
        menu::init(cx);
    }

    host.eval(cx, &bundle, path);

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

#[cfg(test)]
mod tests {
    #[test]
    fn fonts_are_found_in_any_folder() {
        let assets = std::env::temp_dir().join(format!("react-gpui-fonts-{}", std::process::id()));
        let nested = assets.join("fonts/display");

        std::fs::create_dir_all(&nested).unwrap();

        for file in ["a.ttf", "logo.svg", "fonts/b.OTF", "fonts/display/c.ttc"] {
            std::fs::write(assets.join(file), "").unwrap();
        }

        let mut found: Vec<_> = super::fonts(&assets)
            .into_iter()
            .map(|path| path.file_name().unwrap().to_owned())
            .collect();

        found.sort();
        std::fs::remove_dir_all(&assets).unwrap();

        assert_eq!(found, ["a.ttf", "b.OTF", "c.ttc"]);
        assert!(super::fonts(&assets).is_empty());
    }
}
