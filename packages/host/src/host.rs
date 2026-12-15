//! The JavaScript engine and the two functions that join it to GPUI: `__host`, which JavaScript
//! calls, and `__dispatch`, which the host calls. `host.ts` is the other end of both.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    fmt::Display,
    path::Path,
    rc::{Rc, Weak},
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::{
    AnyWindowHandle, App, AppContext, Bounds, ClipboardEntry, ClipboardItem, Global, Image,
    ImageFormat, PathPromptOptions, PromptButton, PromptLevel, QuitMode, TitlebarOptions, Window,
    WindowAppearance, WindowBackgroundAppearance, WindowBounds, WindowKind, WindowOptions, point,
    px, size,
};
use rusty_hermes::{CompileOptions, Function, JsString, Runtime, RuntimeConfig, Value, compile};
use serde_json::{Value as Json, json};

use crate::{
    Context, Factory, Module, stats,
    tree::{Effect, State},
    view::RootView,
};

pub struct Host {
    runtime: Runtime,
    pub state: Rc<RefCell<State>>,
    /// The Rust half of each package built into this host, by name. JavaScript calls them from
    /// inside `__host`, and the host does once JavaScript has returned.
    modules: Rc<RefCell<HashMap<&'static str, Box<dyn Module>>>>,
    /// Where `REACT_GPUI_PROFILE` says to write what JavaScript spent its first ten seconds on,
    /// as a profile Chrome's DevTools opens, until it is written.
    profile: Cell<Option<(String, Instant)>>,
}

/// How GPUI callbacks reach the host.
pub struct HostHandle(pub Rc<Host>);

impl Global for HostHandle {}

/// Sends a message to JavaScript from anywhere that has GPUI's context.
pub fn emit(cx: &mut App, kind: &str, payload: Json) {
    let host = cx.global::<HostHandle>().0.clone();

    host.dispatch(cx, kind, payload);
}

/// The image a `clipboard.writeImage` names: one in a `data:` URI, or a file, which is of the
/// format its name says.
/// ponytail: not one at a URL. Fetch it in JavaScript and give its bytes as a `data:` URI.
fn image(src: &str) -> Result<Image, String> {
    if src.starts_with("data:") {
        return crate::tree::embedded(src).ok_or_else(|| "not an image GPUI reads".to_owned());
    }
    if src.contains("://") {
        return Err(format!("{src} is a URL, which is not taken"));
    }

    let kind = match src.rsplit('.').next().unwrap_or_default() {
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "tif" | "tiff" => "image/tiff",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "ico" => "image/ico",
        _ => return Err(format!("{src} is not an image GPUI reads")),
    };
    let format = ImageFormat::from_mime_type(kind).ok_or("not an image GPUI reads")?;
    let bytes = std::fs::read(src).map_err(|error| format!("{src}: {error}"))?;

    Ok(Image::from_bytes(format, bytes))
}

/// Answers the engine that asked, which a reload may have replaced since: a timer or a fetch
/// started by the old app must not land in the new one, where its id means something else.
fn answer(cx: &mut App, host: &Weak<Host>, kind: &str, payload: Json) {
    if let Some(host) = host.upgrade() {
        host.dispatch(cx, kind, payload);
    }
}

/// Waits for what a dialog gives and settles the promise JavaScript has for it: with what was
/// chosen, or with the platform's reason for showing no dialog. One that went with its window
/// gives nothing, and no one is told.
fn settle<T, E: Display, Gone>(
    cx: &mut App,
    host: Weak<Host>,
    id: Json,
    asked: impl Future<Output = Result<Result<T, E>, Gone>> + 'static,
    value: impl FnOnce(T) -> Json + 'static,
) {
    cx.spawn(async move |cx| {
        let answered = match asked.await {
            Ok(Ok(chosen)) => json!({ "id": id, "value": value(chosen) }),
            Ok(Err(error)) => json!({ "id": id, "error": error.to_string() }),
            Err(_) => return,
        };

        cx.update(|cx| answer(cx, &host, "answer", answered));
    })
    .detach();
}

/// An alert's buttons. To GPUI a plain "OK" or "Cancel" is that button, in any case, and
/// Escape presses the one that cancels: a button in another language says which it is.
fn buttons(options: &Json) -> Vec<PromptButton> {
    options["buttons"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|button| {
            let label = button["label"].as_str().unwrap_or_default().to_owned();

            match (button.as_str(), button["role"].as_str()) {
                (Some(label), _) => label.into(),
                (_, Some("cancel")) => PromptButton::cancel(label),
                (_, Some("ok")) => PromptButton::ok(label),
                _ => PromptButton::new(label),
            }
        })
        .collect()
}

/// Where the answer to a [`Module::call_async`] goes. It can be kept for as long as the answer
/// takes, on GPUI's thread: a task that has it is started with `cx.spawn`.
pub struct Reply {
    host: Weak<Host>,
    module: Rc<str>,
    id: u32,
}

impl Reply {
    /// Settles the promise JavaScript has: `Ok` is what it resolves to, `Err` the message of
    /// the `Error` it rejects with. An app that was reloaded in the meantime hears nothing.
    pub fn send(self, cx: &mut App, answer: Result<Json, String>) {
        let payload = match answer {
            Ok(value) => json!({ "id": self.id, "value": value }),
            Err(error) => json!({ "id": self.id, "error": error }),
        };

        // Not from in here: this may be inside the module's call, which JavaScript would find
        // still going on if it called the module back.
        cx.defer(move |cx| self::answer(cx, &self.host, "native", payload));
    }

    /// What sends the module's events to JavaScript, for a module that has any.
    pub fn events(&self) -> Events {
        Events {
            host: self.host.clone(),
            module: self.module.clone(),
        }
    }
}

/// Sends a module's events to JavaScript, where `native("files").on(event, listener)` hears
/// them. A module gets it from a [`Reply`], and keeps it for as long as it has events to send.
#[derive(Clone)]
pub struct Events {
    host: Weak<Host>,
    module: Rc<str>,
}

impl Events {
    /// Calls every listener JavaScript has for this event of the module, with the payload. An
    /// app that was reloaded since the module got this hears nothing.
    pub fn emit(&self, cx: &mut App, event: &str, payload: Json) {
        let host = self.host.clone();
        let payload = json!({ "module": &*self.module, "event": event, "payload": payload });

        cx.defer(move |cx| answer(cx, &host, "nativeEvent", payload));
    }
}

impl Host {
    pub fn new(context: &Context, modules: &[Factory]) -> rusty_hermes::Result<Rc<Self>> {
        // Without block scoping Hermes gives closures in a `for (let …)` loop one shared variable.
        let profile = std::env::var("REACT_GPUI_PROFILE").ok();
        let runtime = Runtime::with_config(
            RuntimeConfig::builder()
                .enable_block_scoping(true)
                .enable_sample_profiling(profile.is_some())
                .build(),
        )?;

        if profile.is_some() {
            Runtime::enable_sampling_profiler_with_rate(1000.)?;
        }

        let state = Rc::new(RefCell::new(State::default()));
        let started = Instant::now();
        let modules: Rc<RefCell<HashMap<_, _>>> = Rc::new(RefCell::new(
            modules
                .iter()
                .map(|make| make(context))
                .map(|module| (module.name(), module))
                .collect(),
        ));

        let function = Function::from_closure(&runtime, "__host", 2, {
            let state = state.clone();
            let modules = modules.clone();

            move |runtime, _this, arguments| {
                let op = arguments
                    .first()
                    .map(Value::to_rust_string)
                    .transpose()?
                    .unwrap_or_default();
                let payload = match arguments.get(1) {
                    Some(value) if value.is_string() => {
                        serde_json::from_str(&value.to_rust_string()?).unwrap_or(Json::Null)
                    }
                    _ => Json::Null,
                };

                // A package's own module is asked for by name: `storage.get`.
                if let Some((name, method)) = op.split_once('.') {
                    let answer = match modules.borrow_mut().get_mut(name) {
                        Some(module) => module.call(method, payload),
                        None => Err(format!(
                            "no module named {name:?} is built into this app's host"
                        )),
                    };

                    return match answer {
                        Ok(answer) => Ok(JsString::new(runtime, &answer.to_string())?.into()),
                        Err(message) => Err(rusty_hermes::Error::JsException {
                            message,
                            name: None,
                            stack: None,
                        }),
                    };
                }

                match call(&mut state.borrow_mut(), started, &op, payload) {
                    Some(result) => Ok(JsString::new(runtime, &result.to_string())?.into()),
                    None => Ok(Value::undefined(runtime)),
                }
            }
        })?;

        runtime.global().set("__host", function)?;

        Ok(Rc::new(Self {
            runtime,
            state,
            modules,
            profile: Cell::new(profile.map(|file| (file, Instant::now()))),
        }))
    }

    /// Compiles the bundle to Hermes bytecode and runs it.
    /// ponytail: compiles on every launch; compile at build time and embed the bytecode to ship.
    pub fn eval(self: &Rc<Self>, cx: &mut App, source: &str, name: &str) {
        let result = match compile(
            source,
            name,
            &CompileOptions::default().es6_block_scoping(true),
        ) {
            Ok(bytecode) => self
                .runtime
                .prepare_javascript_bytes(&bytecode, name)
                .and_then(|prepared| {
                    self.runtime
                        .evaluate_prepared_javascript(&prepared)
                        .map(drop)
                }),
            Err(error) => {
                eprintln!("{error}");
                Ok(())
            }
        };

        self.finish(cx, result);
    }

    fn dispatch(self: &Rc<Self>, cx: &mut App, kind: &str, payload: Json) {
        let started = Instant::now();
        let result = (|| {
            let dispatch = self.runtime.global().get("__dispatch")?.into_function()?;
            let kind = JsString::new(&self.runtime, kind)?;
            let payload = JsString::new(&self.runtime, &payload.to_string())?;

            dispatch.call(&[kind.into(), payload.into()]).map(drop)
        })();

        stats::js(started.elapsed());
        self.finish(cx, result);
    }

    /// Runs after every entry into JavaScript: promise callbacks first, then whatever it asked for.
    fn finish(self: &Rc<Self>, cx: &mut App, result: rusty_hermes::Result<()>) {
        let started = Instant::now();
        let result = result.and_then(|()| self.runtime.drain_microtasks().map(drop));

        stats::js(started.elapsed());

        if let Err(error) = result {
            eprintln!("[js] {error}");
        }

        if let Some((file, since)) = self.profile.take() {
            if since.elapsed() < Duration::from_secs(10) {
                self.profile.set(Some((file, since)));
            } else {
                Runtime::disable_sampling_profiler();

                match self.runtime.sampled_trace_to_devtools_json() {
                    Ok(trace) => drop(std::fs::write(file, trace)),
                    Err(error) => eprintln!("react-gpui: no profile: {error}"),
                }
            }
        }

        let (effects, dirty) = {
            let mut state = self.state.borrow_mut();
            (
                std::mem::take(&mut state.effects),
                std::mem::take(&mut state.dirty),
            )
        };

        for effect in effects {
            self.perform(cx, effect);
        }

        if dirty {
            // After a reload, the new app's first commit has taken the old windows it has a
            // `<Window>` for. The rest are closed.
            let spare = std::mem::take(&mut self.state.borrow_mut().spare);

            for window in spare {
                with_window(cx, window, |window| window.remove_window());
            }

            cx.refresh_windows();
        }
    }

    fn perform(self: &Rc<Self>, cx: &mut App, effect: Effect) {
        let host = Rc::downgrade(self);

        match effect {
            Effect::Timer { id, ms } => {
                let timer = cx
                    .background_executor()
                    .timer(Duration::from_secs_f64(ms.max(0.) / 1000.));

                cx.spawn(async move |cx| {
                    timer.await;
                    cx.update(|cx| answer(cx, &host, "timer", json!(id)));
                })
                .detach();
            }
            Effect::OpenWindow(id) => self.open_window(cx, id),
            Effect::CloseWindow(window) => with_window(cx, window, |window| window.remove_window()),
            Effect::SetTitle(window, title) => {
                with_window(cx, window, move |window| window.set_window_title(&title))
            }
            Effect::QuitMode(mode) => cx.set_quit_mode(match mode.as_str() {
                "lastWindowClosed" => QuitMode::LastWindowClosed,
                "explicit" => QuitMode::Explicit,
                _ => QuitMode::Default,
            }),
            // macOS only: the windows' titlebars follow. Elsewhere GPUI ignores it.
            Effect::Theme(theme) => cx.set_window_appearance(match theme.as_str() {
                "dark" => Some(WindowAppearance::Dark),
                "light" => Some(WindowAppearance::Light),
                _ => None,
            }),
            Effect::Quit => cx.quit(),
            Effect::Hide => cx.hide(),
            Effect::HideOthers => cx.hide_other_apps(),
            Effect::ShowAll => cx.unhide_other_apps(),
            Effect::Menus => crate::menu::update(cx),
            Effect::Native {
                id,
                module,
                method,
                payload,
            } => {
                let reply = Reply {
                    host,
                    module: module.as_str().into(),
                    id,
                };
                // Taken out for the call and not borrowed for it, so that whatever the module
                // does with GPUI in there, nothing finds the modules locked.
                let taken = self.modules.borrow_mut().remove(module.as_str());

                match taken {
                    Some(mut taken) => {
                        taken.call_async(&method, payload, reply, cx);
                        self.modules.borrow_mut().insert(taken.name(), taken);
                    }
                    None => reply.send(
                        cx,
                        Err(format!(
                            "no module named {module:?} is built into this app's host"
                        )),
                    ),
                }
            }
            Effect::OpenUrl(url) => cx.open_url(&url),
            Effect::ClipboardWrite(text) => cx.write_to_clipboard(ClipboardItem::new_string(text)),
            Effect::ClipboardWriteImage(src) => match image(&src) {
                Ok(image) => cx.write_to_clipboard(ClipboardItem::new_image(&image)),
                Err(error) => eprintln!("react-gpui: clipboard.writeImage: {error}"),
            },
            Effect::ClipboardRead(id, what) => {
                let entries: Vec<_> = cx
                    .read_from_clipboard()
                    .map(|item| item.into_entries().collect())
                    .unwrap_or_default();
                // Which of these the clipboard gives is the platform's to say. On macOS it is
                // the files if it holds any, or else the text, or else the image.
                let value = match what.as_str() {
                    "image" => entries.iter().find_map(|entry| match entry {
                        ClipboardEntry::Image(image) => Some(crate::tree::uri(image).into()),
                        _ => None,
                    }),
                    "files" => entries.iter().find_map(|entry| match entry {
                        ClipboardEntry::ExternalPaths(paths) => Some(crate::view::paths(paths)),
                        _ => None,
                    }),
                    _ => Some(
                        entries
                            .iter()
                            .filter_map(|entry| match entry {
                                ClipboardEntry::String(text) => Some(text.text().as_str()),
                                _ => None,
                            })
                            .collect::<String>()
                            .into(),
                    ),
                };

                cx.defer(move |cx| {
                    answer(cx, &host, "answer", json!({ "id": id, "value": value }))
                });
            }
            Effect::OpenDialog(options) => {
                let flag = |name: &str, default| options[name].as_bool().unwrap_or(default);
                let asked = cx.prompt_for_paths(PathPromptOptions {
                    files: flag("files", true),
                    directories: flag("directories", false),
                    multiple: flag("multiple", false),
                    prompt: options["prompt"]
                        .as_str()
                        .map(|text| text.to_owned().into()),
                });

                settle(cx, host, options["id"].clone(), asked, |paths| {
                    paths
                        .unwrap_or_default()
                        .iter()
                        .map(|path| path.to_string_lossy().into_owned())
                        .collect()
                });
            }
            Effect::SaveDialog(options) => {
                // With no directory the platform starts where it last was.
                let asked = cx.prompt_for_new_path(
                    Path::new(options["directory"].as_str().unwrap_or_default()),
                    options["name"].as_str(),
                );

                settle(cx, host, options["id"].clone(), asked, |path| {
                    path.map(|path| path.to_string_lossy().into_owned()).into()
                });
            }
            // Deferred as every use of a window is: the one that asked may be in use now.
            Effect::Alert(window, options) => cx.defer(move |cx| {
                let id = options["id"].clone();
                let asked = window.and_then(|window| {
                    window
                        .update(cx, |_, window, cx| {
                            let level = match options["level"].as_str() {
                                Some("warning") => PromptLevel::Warning,
                                Some("critical") => PromptLevel::Critical,
                                _ => PromptLevel::Info,
                            };

                            window.prompt(
                                level,
                                options["message"].as_str().unwrap_or_default(),
                                options["detail"].as_str(),
                                &buttons(&options),
                                cx,
                            )
                        })
                        .ok()
                });

                match asked {
                    Some(asked) => settle(
                        cx,
                        host,
                        id,
                        async move { asked.await.map(Ok::<_, String>) },
                        Json::from,
                    ),
                    None => answer(
                        cx,
                        &host,
                        "answer",
                        json!({ "id": id, "error": "alert: the window is not open" }),
                    ),
                }
            }),
            Effect::Window(window, action) => {
                with_window(cx, window, move |window| match action.as_str() {
                    "close" => window.remove_window(),
                    "minimize" => window.minimize_window(),
                    "zoom" => window.zoom_window(),
                    "toggleFullscreen" => window.toggle_fullscreen(),
                    _ => eprintln!("[host] unknown window action {action:?}"),
                })
            }
            #[cfg(feature = "fetch")]
            Effect::Fetch(request) => {
                let root = self.state.borrow().root.clone();

                cx.spawn(async move |cx| {
                    let mut events = crate::fetch::run(request, root);

                    while let Some(event) = events.recv().await {
                        cx.update(|cx| answer(cx, &host, "network", event));
                    }
                })
                .detach();
            }
            Effect::Subtle(request) => {
                let id = request["id"].clone();
                #[cfg(feature = "crypto")]
                let done = cx
                    .background_executor()
                    .spawn(async move { crate::crypto::run(&request) });
                #[cfg(not(feature = "crypto"))]
                let done = std::future::ready(Err::<Json, _>(
                    "this build of react-gpui was compiled without the `crypto` feature",
                ));

                settle(
                    cx,
                    host,
                    id,
                    async move { Ok::<_, ()>(done.await) },
                    |value| value,
                );
            }
            #[cfg(feature = "fetch")]
            Effect::Socket(mut events) => {
                cx.spawn(async move |cx| {
                    // An app that was reloaded stops listening, which closes its socket.
                    while let Some(event) = events.recv().await
                        && host.upgrade().is_some()
                    {
                        cx.update(|cx| answer(cx, &host, "network", event));
                    }
                })
                .detach();
            }
            // A build without the network says so to whichever asked: a request, or a socket.
            #[cfg(not(feature = "fetch"))]
            Effect::Fetch(request) => {
                let error = "this build of react-gpui was compiled without the `fetch` feature";
                let event = match &request["socketId"] {
                    Json::Null => json!([
                        "didCompleteNetworkResponse",
                        [request["requestId"], error, false]
                    ]),
                    id => json!(["websocketFailed", { "id": id, "message": error }]),
                };

                cx.defer(move |cx| answer(cx, &host, "network", event));
            }
        }
    }

    fn open_window(&self, cx: &mut App, id: u32) {
        let Some(props) = self
            .state
            .borrow()
            .nodes
            .get(&id)
            .map(|node| node.props.clone())
        else {
            return;
        };
        let number = |name: &str| {
            props
                .get(name)
                .and_then(Json::as_f64)
                .map(|value| value as f32)
        };
        let flag =
            |name: &str, default: bool| props.get(name).and_then(Json::as_bool).unwrap_or(default);
        let text = |name: &str| props.get(name).and_then(Json::as_str).unwrap_or_default();

        if self.reuse_window(cx, id, text("title")) {
            return;
        }

        let extent = size(
            px(number("width").unwrap_or(800.)),
            px(number("height").unwrap_or(600.)),
        );
        let bounds = match (number("x"), number("y")) {
            (Some(x), Some(y)) => Bounds::new(point(px(x), px(y)), extent),
            _ => Bounds::centered(None, extent, cx),
        };
        let min_size = (number("minWidth").is_some() || number("minHeight").is_some()).then(|| {
            size(
                px(number("minWidth").unwrap_or(0.)),
                px(number("minHeight").unwrap_or(0.)),
            )
        });

        let options = WindowOptions {
            window_bounds: Some(match text("state") {
                "maximized" => WindowBounds::Maximized(bounds),
                "fullscreen" => WindowBounds::Fullscreen(bounds),
                _ => WindowBounds::Windowed(bounds),
            }),
            titlebar: Some(TitlebarOptions {
                title: props
                    .get("title")
                    .and_then(Json::as_str)
                    .map(|title| title.to_owned().into()),
                appears_transparent: flag("titlebarTransparent", false),
                // macOS only. Elsewhere GPUI ignores it.
                traffic_light_position: props.get("trafficLights").and_then(|at| {
                    Some(point(
                        px(at.get("x")?.as_f64()? as f32),
                        px(at.get("y")?.as_f64()? as f32),
                    ))
                }),
            }),
            kind: match text("kind") {
                "popUp" => WindowKind::PopUp,
                "floating" => WindowKind::Floating,
                "dialog" => WindowKind::Dialog,
                _ => WindowKind::Normal,
            },
            window_background: match text("background") {
                "transparent" => WindowBackgroundAppearance::Transparent,
                "blurred" => WindowBackgroundAppearance::Blurred,
                "mica" => WindowBackgroundAppearance::MicaBackdrop,
                "micaAlt" => WindowBackgroundAppearance::MicaAltBackdrop,
                _ => WindowBackgroundAppearance::Opaque,
            },
            window_min_size: min_size,
            // An app that draws its own title bar says which of it moves the window, with
            // `dragWindow`. Left to itself, macOS moves the window from a strip along its top
            // and holds back each press there to see whether it is a double click.
            app_owns_titlebar_drag: flag("titlebarTransparent", false),
            is_resizable: flag("resizable", true),
            is_minimizable: flag("minimizable", true),
            is_movable: flag("movable", true),
            focus: flag("focus", true),
            show: flag("show", true),
            ..Default::default()
        };

        let window = cx.open_window(options, move |window, cx| {
            cx.new(|cx| RootView::new(id, window, cx))
        });
        let state = self.state.clone();

        cx.spawn(async move |cx| match window.await {
            Ok(window) => {
                state.borrow_mut().windows.insert(id, window.into());
                // Until now JavaScript has assumed the size in the `<Window>`'s props.
                window
                    .update(cx, |_, window, cx| crate::view::report(cx, id, window))
                    .ok();
            }
            Err(error) => eprintln!("could not open the window: {error}"),
        })
        .detach();
    }
}

impl Host {
    /// After a reload, gives the new app a window the old one left open, if there is one. The
    /// window keeps its place, its size and the options it was opened with; only its title and
    /// what it shows follow the new `<Window>`.
    fn reuse_window(&self, cx: &mut App, id: u32, title: &str) -> bool {
        loop {
            let Some(window) = self.state.borrow_mut().spare.pop_front() else {
                return false;
            };
            let size = window.update(cx, |root, window, cx| {
                let view = root.downcast::<RootView>().ok()?;

                view.update(cx, |view, cx| {
                    view.node = id;
                    cx.notify();
                });
                window.set_window_title(title);

                Some(window.viewport_size())
            });

            // A window that was closed in the meantime fails here, and the next one is tried.
            if let Ok(Some(size)) = size {
                self.state.borrow_mut().windows.insert(id, window);
                // The new `<Window>` assumes the size in its props until it is told otherwise.
                cx.defer(move |cx| {
                    crate::view::resized(cx, id, size);
                    window
                        .update(cx, |_, window, cx| crate::view::report(cx, id, window))
                        .ok();
                });

                return true;
            }
        }
    }
}

/// Runs `action` on a window once the current update has ended. While a window handles an event
/// GPUI has it checked out, so updating it from inside its own click handler would fail.
pub fn with_window(
    cx: &mut App,
    window: AnyWindowHandle,
    action: impl FnOnce(&mut Window) + 'static,
) {
    cx.defer(move |cx| {
        // A window the user has already closed is not an error.
        let _ = window.update(cx, |_, window, _| action(window));
    });
}

/// Handles one `__host(op, payload)` call. It may only touch `state`: GPUI's context is borrowed
/// by whoever called into JavaScript, so anything that needs it is queued as an [`Effect`].
fn call(state: &mut State, started: Instant, op: &str, payload: Json) -> Option<Json> {
    match op {
        "commit" => state.commit(payload),
        "timer" => state.effects.push(Effect::Timer {
            id: payload["id"].as_u64().unwrap_or(0) as u32,
            ms: payload["ms"].as_f64().unwrap_or(0.),
        }),
        "app" => state.effects.push(Effect::QuitMode(
            payload["quitMode"].as_str().unwrap_or_default().to_owned(),
        )),
        "theme" => {
            let theme = payload.as_str().unwrap_or_default();

            state.forced = matches!(theme, "dark" | "light");
            state.effects.push(Effect::Theme(theme.to_owned()));
        }
        "quit" => state.effects.push(Effect::Quit),
        "hide" => state.effects.push(Effect::Hide),
        "hideOthers" => state.effects.push(Effect::HideOthers),
        "showAll" => state.effects.push(Effect::ShowAll),
        "openUrl" => state.effects.push(Effect::OpenUrl(
            payload.as_str().unwrap_or_default().to_owned(),
        )),
        "clipboardWrite" => state.effects.push(Effect::ClipboardWrite(
            payload.as_str().unwrap_or_default().to_owned(),
        )),
        "clipboardWriteImage" => {
            let src = payload.as_str().unwrap_or_default();

            // A file is found as an `<Image>`'s is: beside the bundle, unless the path is whole.
            // What has a scheme is no file.
            state
                .effects
                .push(Effect::ClipboardWriteImage(if src.contains(':') {
                    src.to_owned()
                } else {
                    state.root.join(src).to_string_lossy().into_owned()
                }));
        }
        "clipboardRead" => state.effects.push(Effect::ClipboardRead(
            payload["id"].as_u64().unwrap_or(0) as u32,
            payload["what"].as_str().unwrap_or_default().to_owned(),
        )),
        "openDialog" => state.effects.push(Effect::OpenDialog(payload)),
        "saveDialog" => state.effects.push(Effect::SaveDialog(payload)),
        "alert" => {
            let window = payload["window"].as_u64().unwrap_or(0) as u32;

            state
                .effects
                .push(Effect::Alert(state.windows.get(&window).copied(), payload));
        }
        "window" => {
            let id = payload["id"].as_u64().unwrap_or(0) as u32;
            let action = payload["action"].as_str().unwrap_or_default();

            // ponytail: a call made before the window has opened (a ref used in a mount effect) is dropped.
            match state.windows.get(&id) {
                Some(&window) if action == "setTitle" => state.effects.push(Effect::SetTitle(
                    window,
                    payload["title"].as_str().unwrap_or_default().to_owned(),
                )),
                Some(&window) => state
                    .effects
                    .push(Effect::Window(window, action.to_owned())),
                None => eprintln!("[host] {action}: window {id} is not open"),
            }
        }
        // `ref.focus()` and `ref.blur()`. The windows are painted again, and the node does it then.
        "focus" => {
            state.wanted.set(Some((
                payload["id"].as_u64().unwrap_or(0) as u32,
                if payload["focus"].as_bool().unwrap_or(true) {
                    crate::tree::Ask::Focus
                } else {
                    crate::tree::Ask::Blur
                },
            )));
            state.dirty = true;
        }
        // `ref.scrollIntoView()`, which the node does when it is next painted, and `ref.scrollTo()`
        // and `ref.scrollBy()`, done or begun here: GPUI keeps the offset inside the content.
        "scroll" => {
            let id = payload["id"].as_u64().unwrap_or(0) as u32;

            if payload["show"].as_bool() == Some(true) {
                state.wanted.set(Some((id, crate::tree::Ask::Show)));
            } else if state.nodes.contains_key(&id) {
                // A view that has not been painted yet starts where it is put.
                let scroll = state.scrolls.get_mut().entry(id).or_default();
                let now = scroll.handle.offset();
                let to = |axis: &str, now| payload[axis].as_f64().map_or(now, |to| px(-to as f32));

                // `ref.scrollBy()` gives distances, which are from nowhere.
                if payload["by"].as_bool() == Some(true) {
                    scroll.shift(point(to("x", px(0.)), to("y", px(0.))));
                } else {
                    scroll.go(
                        point(to("x", now.x), to("y", now.y)),
                        payload["animated"].as_bool() == Some(true),
                    );
                }
            }

            state.dirty = true;
        }
        "fetch" => state.effects.push(Effect::Fetch(payload)),
        "subtle" => state.effects.push(Effect::Subtle(payload)),
        #[cfg(feature = "fetch")]
        "socketConnect" => state
            .effects
            .push(Effect::Socket(crate::socket::connect(payload))),
        #[cfg(not(feature = "fetch"))]
        "socketConnect" => state.effects.push(Effect::Fetch(payload)),
        #[cfg(feature = "fetch")]
        "socketSend" => crate::socket::send(&payload),
        #[cfg(feature = "fetch")]
        "socketClose" => crate::socket::close(&payload),
        #[cfg(feature = "fetch")]
        "socketBlobs" => crate::socket::blobs(&payload),
        #[cfg(feature = "fetch")]
        "abort" => crate::fetch::abort(payload.as_u64().unwrap_or(0)),
        "fileInfo" => {
            let path = state.root.join(payload.as_str().unwrap_or_default());
            let found = std::fs::metadata(&path)
                .ok()
                .filter(|found| found.is_file());

            return Some(json!({
                "exists": found.is_some(),
                "size": found.map_or(0, |found| found.len()),
                "type": mime_guess::from_path(&path).first_raw().unwrap_or_default(),
            }));
        }
        "blobCreate" => {
            let id = payload["blobId"].as_str().unwrap_or_default();

            if let Err(error) = crate::blob::create(id, &payload["parts"]) {
                eprintln!("[host] a blob could not be made: {error}");
            }
        }
        "blobFile" => {
            let path = state
                .root
                .join(payload["path"].as_str().unwrap_or_default());
            let size = std::fs::metadata(&path).map_or(0, |found| found.len());
            let kind = mime_guess::from_path(&path).first_raw().unwrap_or_default();

            crate::blob::file(payload["blobId"].as_str().unwrap_or_default(), path);

            return Some(json!({ "size": size, "type": kind }));
        }
        // Bytes that JavaScript has, an answer's that it read as a stream for one.
        "blobKeep" => {
            let bytes = STANDARD.decode(payload.as_str().unwrap_or_default());

            return Some(json!(crate::blob::keep(bytes.unwrap_or_default())));
        }
        "blobRelease" => crate::blob::release(payload.as_str().unwrap_or_default()),
        "blobRead" => {
            let data = &payload["data"];
            let read = crate::blob::find(data).and_then(|slice| slice.read());

            return Some(match (read, payload["as"].as_str()) {
                (Err(error), _) => json!({ "error": error }),
                (Ok(bytes), Some("url")) => {
                    let kind = data["type"].as_str().filter(|kind| !kind.is_empty());

                    json!({ "text": format!(
                        "data:{};base64,{}",
                        kind.unwrap_or("application/octet-stream"),
                        STANDARD.encode(bytes)
                    ) })
                }
                (Ok(bytes), _) => json!({ "text": String::from_utf8_lossy(&bytes) }),
            });
        }
        "native" => state.effects.push(Effect::Native {
            id: payload["id"].as_u64().unwrap_or(0) as u32,
            module: payload["module"].as_str().unwrap_or_default().to_owned(),
            method: payload["method"].as_str().unwrap_or_default().to_owned(),
            payload: payload["payload"].clone(),
        }),
        "log" => {
            let message = payload["message"].as_str().unwrap_or_default();

            match payload["level"].as_str() {
                Some("warn" | "error") => eprintln!("{message}"),
                _ => println!("{message}"),
            }
        }
        // What a `StyleSheet` style can depend on before its window has opened and reported in.
        "runtime" => {
            return Some(json!({ "theme": state.theme, "platform": std::env::consts::OS }));
        }
        "now" => return Some(json!(started.elapsed().as_secs_f64() * 1000.)),
        "random" => {
            let mut bytes = vec![0u8; payload.as_u64().unwrap_or(0).min(65536) as usize];

            getrandom::fill(&mut bytes)
                .expect("the operating system's random number generator failed");

            return Some(json!(bytes));
        }
        _ => eprintln!("[host] unknown op {op:?}"),
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Module;

    #[test]
    fn an_alerts_buttons_say_which_cancels() {
        let options = json!({
            "buttons": ["Save", "cancel", { "label": "Abbrechen", "role": "cancel" }, { "label": "Ja" }],
        });

        assert_eq!(
            buttons(&options),
            [
                PromptButton::new("Save"),
                PromptButton::cancel("Cancel"),
                PromptButton::cancel("Abbrechen"),
                PromptButton::new("Ja"),
            ]
        );
    }

    struct Counter(u64);

    impl Module for Counter {
        fn name(&self) -> &'static str {
            "counter"
        }

        fn call(&mut self, method: &str, payload: Json) -> Result<Json, String> {
            match method {
                "add" => {
                    self.0 += payload.as_u64().unwrap_or(0);

                    Ok(json!({ "count": self.0 }))
                }
                _ => Err(format!("counter has no {method}")),
            }
        }
    }

    #[test]
    fn a_call_reaches_its_module() {
        let context = Context::new("check");
        let host = Host::new(&context, &[|_| Box::new(Counter(0))]).unwrap();

        assert!(context.data.ends_with("check"));

        let eval = |source: &str| {
            host.runtime
                .eval(source)
                .and_then(|value| value.to_rust_string())
                .unwrap()
        };

        // It keeps what it is told, and answers in JSON.
        assert_eq!(
            eval(r#"__host("counter.add", "2"); __host("counter.add", "3")"#),
            r#"{"count":5}"#
        );
        // What it refuses is thrown, and so is a call to a module that is not there.
        assert_eq!(
            eval(r#"try { __host("counter.reset") } catch (error) { error.message }"#),
            "counter has no reset"
        );
        assert_eq!(
            eval(r#"try { __host("storage.get") } catch (error) { error.message }"#),
            r#"no module named "storage" is built into this app's host"#
        );

        // A call that is answered later waits for JavaScript to return, and GPUI's context.
        host.runtime
            .eval(r#"__host("native", '{"id":7,"module":"counter","method":"add","payload":2}')"#)
            .unwrap();
        assert!(matches!(
            host.state.borrow().effects.as_slice(),
            [Effect::Native { id: 7, module, method, payload }]
                if module == "counter" && method == "add" && payload == &json!(2)
        ));
    }
}
