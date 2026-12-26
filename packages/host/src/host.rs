//! The JavaScript engine and the two functions that join it to GPUI: `__host`, which JavaScript
//! calls, and `__dispatch`, which the host calls. `host.ts` is the other end of both.

use std::{
    borrow::Cow,
    cell::{Cell, RefCell},
    collections::{BTreeMap, HashSet},
    fmt::Display,
    path::Path,
    rc::{Rc, Weak},
    time::{Duration, Instant},
};

use gpui::{
    AnyWindowHandle, App, AppContext, Bounds, ClipboardEntry, ClipboardItem, Global, Image,
    ImageFormat, PathPromptOptions, PromptButton, PromptLevel, QuitMode, SharedString,
    SystemNotification, SystemNotificationAction, TitlebarOptions, Window, WindowAppearance,
    WindowBackgroundAppearance, WindowBounds, WindowId, WindowKind, WindowOptions, point, px, size,
};
use rusty_hermes::{CompileOptions, Function, JsString, Runtime, RuntimeConfig, Value};
use serde_json::{Value as Json, json};

use crate::{
    Context, Factory, Module,
    rows::Rows,
    tree::{Ask, Effect, State},
    view::RootView,
};

pub struct Host {
    runtime: Runtime,
    pub state: Rc<RefCell<State>>,
    /// The Rust half of each package built into this host, by name. JavaScript calls them from
    /// inside `__host`, and the host does once JavaScript has returned.
    /// They start in that order, so of two that bind the same key it is always the same one's.
    modules: Rc<RefCell<BTreeMap<&'static str, Box<dyn Module>>>>,
    /// Where `REACT_GPUI_PROFILE` says to write what JavaScript spent its first ten seconds on,
    /// as a profile Chrome's DevTools opens, until it is written.
    profile: Cell<Option<(String, Instant)>>,
    /// Since when JavaScript has waited to be told of a frame, while it does.
    awaited: Cell<Option<Instant>>,
    /// The windows that are to tell of their next frame. One that is not seen has none until it
    /// is, so a window is not asked again before it has told.
    telling: RefCell<HashSet<WindowId>>,
}

/// How GPUI callbacks reach the host.
pub struct HostHandle(pub Rc<Host>);

impl Global for HostHandle {}

/// Sends a message to JavaScript from anywhere that has GPUI's context.
pub fn emit(cx: &mut App, kind: &str, payload: Json) {
    let host = cx.global::<HostHandle>().0.clone();

    host.dispatch(cx, kind, payload);
}

/// Does what the ref of a node does, for a screen reader.
pub fn ask(cx: &mut App, id: u32, ask: Ask) {
    let host = cx.global::<HostHandle>().0.clone();

    host.state.borrow_mut().ask(id, ask);
    host.finish(cx, Ok(()));
}

/// What `Notifications.show` was given, as GPUI has it.
fn notification(options: &Json) -> SystemNotification {
    let text = |value: &Json| SharedString::from(value.as_str().unwrap_or_default().to_owned());

    SystemNotification {
        tag: text(&options["tag"]),
        title: text(&options["title"]),
        body: text(&options["body"]),
        actions: options["actions"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|action| SystemNotificationAction {
                id: text(&action["id"]),
                label: text(&action["label"]),
            })
            .collect(),
    }
}

/// Whether this is the program of a Mac app, which macOS asks of one that shows notifications.
fn in_an_app() -> bool {
    std::env::current_exe().is_ok_and(|host| {
        host.parent()
            .is_some_and(|folder| folder.ends_with("Contents/MacOS"))
    })
}

/// What `Files.pick` says of each path that was chosen. Its type is by its name, as for a
/// file that is uploaded.
fn picked(path: &Path) -> Json {
    let data = std::fs::metadata(path).ok();
    let directory = data.as_ref().is_some_and(|data| data.is_dir());
    let kind = if directory {
        "inode/directory"
    } else {
        mime_guess::from_path(path).first_raw().unwrap_or_default()
    };

    json!({
        "name": path.file_name().unwrap_or(path.as_os_str()).to_string_lossy(),
        "path": path.to_string_lossy(),
        "size": data.filter(|data| data.is_file()).map_or(0, |data| data.len()),
        "type": kind,
    })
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

/// What a `<Window>` asks for that a window is only given as it is opened: every prop that
/// `open_window` reads but the title, which a window can be given at any time.
fn opened_with(props: &serde_json::Map<String, Json>) -> Json {
    [
        "background",
        "focus",
        "height",
        "kind",
        "minHeight",
        "minWidth",
        "minimizable",
        "movable",
        "resizable",
        "show",
        "state",
        "titlebarTransparent",
        "trafficLights",
        "width",
        "x",
        "y",
    ]
    .into_iter()
    .filter_map(|name| Some((name.to_owned(), props.get(name)?.clone())))
    .collect::<serde_json::Map<_, _>>()
    .into()
}

/// Compiles a bundle to Hermes bytecode, for the engine that is built into this host. `name`
/// is what the stack traces of what runs call the source. Optimizing takes several times as
/// long and makes what runs faster, which is worth it for what is compiled once, to ship.
pub fn compile(source: &str, name: &str, optimize: bool) -> Result<Vec<u8>, String> {
    rusty_hermes::compile(
        source,
        name,
        &CompileOptions::default()
            .es6_block_scoping(true)
            .optimize(optimize),
    )
    .map_err(|error| error.to_string())
}

impl Host {
    /// Has each module do what it does once, before the app runs.
    pub fn start(&self, cx: &mut App) {
        for module in self.modules.borrow_mut().values_mut() {
            module.start(cx);
        }
    }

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

        let started = Instant::now();
        let modules: BTreeMap<_, _> = modules
            .iter()
            .map(|make| make(context))
            .map(|module| (module.name(), module))
            .collect();
        let draws = modules
            .iter()
            .flat_map(|(name, module)| {
                module
                    .elements()
                    .iter()
                    .map(move |&(element, draw)| (format!("{name}.{element}"), draw))
            })
            .collect();
        let state = Rc::new(RefCell::new(State {
            draws,
            roots: modules.values().filter_map(|it| it.root()).collect(),
            grips: modules.values().filter_map(|it| it.grip()).collect(),
            ..State::default()
        }));
        let modules = Rc::new(RefCell::new(modules));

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
                    Some(value) if value.is_string() => read(&op, &value.to_rust_string()?),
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
            awaited: Cell::default(),
            telling: RefCell::default(),
        }))
    }

    /// Runs the bundle. One that is Hermes bytecode already, as a packaged app's is, runs as
    /// it is. Source is compiled first, each time it is loaded: an app that is being
    /// developed has source, so that what runs is what was just written. It is compiled
    /// without optimizing, so that a change shows as soon as it can.
    pub fn eval(self: &Rc<Self>, cx: &mut App, bundle: &[u8], name: &str) {
        let bytecode = if Runtime::is_hermes_bytecode(bundle) {
            Ok(Cow::Borrowed(bundle))
        } else {
            std::str::from_utf8(bundle)
                .map_err(|error| format!("{name} is not text: {error}"))
                .and_then(|source| compile(source, name, false))
                .map(Cow::Owned)
        };
        let result = match bytecode {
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

    /// Runs some JavaScript and gives what it comes to, for the tests.
    #[cfg(any(test, feature = "harness"))]
    pub fn run(&self, source: &str) -> String {
        self.runtime
            .eval(source)
            .and_then(|value| value.to_rust_string())
            .unwrap()
    }

    fn dispatch(self: &Rc<Self>, cx: &mut App, kind: &str, payload: Json) {
        let result = (|| {
            let dispatch = self.runtime.global().get("__dispatch")?.into_function()?;
            let kind = JsString::new(&self.runtime, kind)?;
            let payload = JsString::new(&self.runtime, &payload.to_string())?;

            dispatch.call(&[kind.into(), payload.into()]).map(drop)
        })();

        self.finish(cx, result);
    }

    /// Runs after every entry into JavaScript: promise callbacks first, then whatever it asked for.
    fn finish(self: &Rc<Self>, cx: &mut App, result: rusty_hermes::Result<()>) {
        let result = result.and_then(|()| self.runtime.drain_microtasks().map(drop));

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

        // Windows are closed last, once it is known whether others are on their way.
        let (closes, mut effects): (Vec<_>, Vec<_>) = effects
            .into_iter()
            .partition(|effect| matches!(effect, Effect::CloseWindow(_)));

        outside_in(&mut effects);

        for effect in effects.into_iter().chain(closes) {
            self.perform(cx, effect);
        }

        if !dirty.is_empty() {
            // After a reload, the new app's first commit has taken the old windows it has a
            // `<Window>` for. The rest are closed.
            let spare = std::mem::take(&mut self.state.borrow_mut().spare);

            for window in spare {
                with_window(cx, window, |window| window.remove_window());
            }

            // What the commit took out of the tree may now go from memory.
            let (shown, embeds) = {
                let state = self.state.borrow();

                (state.images(), state.embeds())
            };

            crate::images::trim(&shown, &embeds, cx);

            // A window nothing changed in is left as it is.
            for node in dirty {
                let window = self.state.borrow().windows.get(&node).copied();

                if let Some(window) = window {
                    with_window(cx, window, |window| window.refresh());
                }
            }
        }
    }

    /// Tells JavaScript that a frame is about to be drawn, if it waits for one.
    fn frame(self: &Rc<Self>, cx: &mut App) {
        if self.awaited.take().is_some() {
            self.dispatch(cx, "frame", Json::Null);
        }
    }

    fn perform(self: &Rc<Self>, cx: &mut App, effect: Effect) {
        let host = Rc::downgrade(self);

        match effect {
            Effect::Timer { id, ms } => {
                let timer = cx.background_executor().timer(Duration::from_secs_f64(
                    ms.clamp(0., f64::from(u32::MAX)) / 1000.,
                ));

                cx.spawn(async move |cx| {
                    timer.await;
                    cx.update(|cx| answer(cx, &host, "timer", json!(id)));
                })
                .detach();
            }
            // Before the next frame, as for the wheel.
            Effect::Rows(id) => {
                let (scroll, listens) = {
                    let state = self.state.borrow();

                    (
                        state.scroll(id),
                        state
                            .nodes
                            .get(&id)
                            .is_some_and(|node| node.hears("scroll")),
                    )
                };

                scroll.tell(id, listens, cx);
            }
            // As often as the screen draws, whichever window is first. A window that is not seen
            // draws nothing, and one that closes never will: it is once a second without one.
            Effect::Frame => {
                let asked = Some(Instant::now());
                let timer = cx.background_executor().timer(Duration::from_secs(1));

                self.awaited.set(asked);

                for &window in self.state.borrow().windows.values() {
                    let (id, host) = (window.window_id(), host.clone());

                    if self.telling.borrow_mut().insert(id) {
                        with_window(cx, window, move |window| {
                            window.on_next_frame(move |_, cx| {
                                if let Some(host) = host.upgrade() {
                                    host.telling.borrow_mut().remove(&id);
                                    host.frame(cx);
                                }
                            });
                        });
                    }
                }

                cx.spawn(async move |cx| {
                    timer.await;
                    cx.update(|cx| {
                        if let Some(host) = host.upgrade()
                            && host.awaited.get() == asked
                        {
                            host.frame(cx);
                        }
                    });
                })
                .detach();
            }
            Effect::OpenWindow(id) => self.open_window(cx, id),
            Effect::CloseWindow(window) => {
                let mut state = self.state.borrow_mut();

                if state.opening > 0 {
                    state.closing.push(window);
                } else {
                    with_window(cx, window, |window| window.remove_window());
                }
            }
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
            Effect::ShowNotification(options) => {
                // GPUI drops it, and says so only in a log that nothing reads.
                if cfg!(target_os = "macos") && !in_an_app() {
                    eprintln!(
                        "react-gpui: macOS shows the notifications of a packaged app only, so \
                         none in development"
                    );
                }

                cx.show_system_notification(notification(&options));
            }
            Effect::DismissNotification(tag) => cx.dismiss_system_notification(&tag).detach(),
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
                        .map(|path| picked(path))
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
            Effect::Alert(options) => cx.defer(move |cx| {
                let id = options["id"].clone();
                // The window in front, or any while the app is behind.
                let window = cx.active_window().or_else(|| cx.windows().first().copied());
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
                        json!({ "id": id, "error": "alert: no window is open" }),
                    ),
                }
            }),
            Effect::Window(window, action) => {
                with_window(cx, window, move |window| match action.as_str() {
                    "focus" => window.activate_window(),
                    "minimize" => window.minimize_window(),
                    "zoom" => window.zoom_window(),
                    "toggleFullscreen" => window.toggle_fullscreen(),
                    _ => eprintln!("[host] unknown window action {action:?}"),
                })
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

        let opened = opened_with(&props);

        // A window that was opened with something else stays until the new one is open, and
        // is closed then: an app that quits with its last window would quit in between.
        let replaced = match self.reuse_window(cx, id, text("title"), &opened) {
            Ok(()) => return,
            Err(replaced) => replaced,
        };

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
            // What Linux knows a window's app by, and finds its name and icon with, in the
            // app's entry among the desktop's.
            app_id: cx
                .try_global::<crate::Modules>()
                .map(|modules| modules.0.name.clone()),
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
            cx.new(|cx| RootView::new(id, opened, window, cx))
        });
        let state = self.state.clone();

        state.borrow_mut().opening += 1;

        cx.spawn(async move |cx| match window.await {
            Ok(window) => {
                if let Some(replaced) = replaced {
                    replaced
                        .update(cx, |_, window, _| window.remove_window())
                        .ok();
                }

                // React may have removed its `<Window>` in the meantime, or a reload replaced the
                // app. Nothing has this window then, and nothing else would close it.
                let gone = cx.update(|cx| {
                    let host = cx.global::<HostHandle>().0.clone();
                    let gone =
                        !Rc::ptr_eq(&host.state, &state) || !state.borrow().nodes.contains_key(&id);

                    if gone {
                        opened_one(cx, &state, None);
                        host.perform(cx, Effect::CloseWindow(window.into()));
                    }

                    gone
                });

                if gone {
                    return;
                }

                state.borrow_mut().windows.insert(id, window.into());
                cx.update(|cx| opened_one(cx, &state, Some(id)));
                // Until now JavaScript has assumed the size in the `<Window>`'s props.
                window
                    .update(cx, |_, window, cx| crate::view::report(cx, id, window))
                    .ok();
            }
            Err(error) => {
                eprintln!("could not open the window: {error}");
                cx.update(|cx| opened_one(cx, &state, None));
            }
        })
        .detach();
    }
}

impl Host {
    /// After a reload, gives the new app a window the old one left open, if there is one that
    /// was opened with what the new `<Window>` asks for. The window keeps its place and its
    /// size; its title and what it shows follow the new `<Window>`. One that was opened with
    /// something else is given back, for a new window to take its place as when the app
    /// starts: a window cannot be given another title bar, kind or background once it is open.
    fn reuse_window(
        &self,
        cx: &mut App,
        id: u32,
        title: &str,
        opened: &Json,
    ) -> Result<(), Option<AnyWindowHandle>> {
        loop {
            let Some(window) = self.state.borrow_mut().spare.pop_front() else {
                return Err(None);
            };
            let size = window.update(cx, |root, window, cx| {
                let view = root.downcast::<RootView>().ok()?;

                if view.read(cx).opened != *opened {
                    // It is there until the new one is open, and the new app's ids are the old
                    // one's: it would draw and speak for the new app's window.
                    view.update(cx, |view, _| view.node = u32::MAX);
                    return Some(None);
                }

                // A new view, and not the old one with another node: GPUI keeps what is an
                // element's by its id and its view's, and the new app's ids are the old one's.
                window.replace_root(cx, |window, cx| {
                    RootView::new(id, opened.clone(), window, cx)
                });
                window.set_window_title(title);

                Some(Some(window.viewport_size()))
            });

            // The next window is another `<Window>`'s to take, not this one's.
            if let Ok(Some(None)) = size {
                return Err(Some(window));
            }

            // A window that was closed in the meantime fails here, and the next one is tried.
            if let Ok(Some(Some(size))) = size {
                self.state.borrow_mut().windows.insert(id, window);
                // The new `<Window>` assumes the size in its props until it is told otherwise.
                cx.defer(move |cx| {
                    crate::view::resized(cx, id, size);
                    window
                        .update(cx, |_, window, cx| crate::view::report(cx, id, window))
                        .ok();
                });

                return Ok(());
            }
        }
    }
}

/// One window that was on its way is open, or failed to: does what was asked of it in the
/// meantime, and closes what waited for the last of them.
fn opened_one(cx: &mut App, state: &RefCell<State>, id: Option<u32>) {
    let (early, closing) = {
        let mut state = state.borrow_mut();

        state.opening -= 1;

        let (early, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut state.early)
            .into_iter()
            .partition(|payload| payload["id"].as_u64() == id.map(u64::from));

        state.early = rest;

        let closing = if state.opening == 0 {
            std::mem::take(&mut state.closing)
        } else {
            Vec::new()
        };

        (early, closing)
    };
    let host = cx.global::<HostHandle>().0.clone();

    for payload in early {
        let window = id.and_then(|id| state.borrow().windows.get(&id).copied());

        if let Some(window) = window {
            host.perform(cx, window_effect(window, &payload));
        }
    }

    for window in closing {
        with_window(cx, window, |window| window.remove_window());
    }
}

/// React puts what is inside a window there first, a window too, which would open behind the one
/// it is in. Ids count up from the outside in. What else is asked for stays where it is.
fn outside_in(effects: &mut [Effect]) {
    let mut opens: Vec<_> = effects
        .iter_mut()
        .filter_map(|effect| match effect {
            Effect::OpenWindow(id) => Some(id),
            _ => None,
        })
        .collect();
    let mut ids: Vec<_> = opens.iter().map(|id| **id).collect();

    ids.sort_unstable();

    for (open, id) in opens.iter_mut().zip(ids) {
        **open = id;
    }
}

/// What a call on a window's ref, or `app.window`, asks of it.
fn window_effect(window: AnyWindowHandle, payload: &Json) -> Effect {
    match payload["action"].as_str().unwrap_or_default() {
        "setTitle" => Effect::SetTitle(
            window,
            payload["title"].as_str().unwrap_or_default().to_owned(),
        ),
        "close" => Effect::CloseWindow(window),
        action => Effect::Window(window, action.to_owned()),
    }
}

/// Tells a `<Window>` that the user closed its window. One React removed is gone from the tree
/// by now, so nothing is said of it.
pub fn closed(cx: &mut App, window: gpui::WindowId) {
    let Some(host) = cx.try_global::<HostHandle>().map(|host| host.0.clone()) else {
        return;
    };

    // The frame it was asked for will not come.
    host.telling.borrow_mut().remove(&window);

    let id = {
        let mut state = host.state.borrow_mut();
        let id = state
            .windows
            .iter()
            .find(|(_, handle)| handle.window_id() == window)
            .map(|(&id, _)| id);

        if let Some(id) = id {
            state.windows.remove(&id);
        }

        id
    };

    if let Some(id) = id {
        cx.defer(move |cx| emit(cx, "event", json!({ "id": id, "type": "close" })));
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

/// What JavaScript sent. One of its strings that was cut in the middle of an emoji has half of a
/// character in it, which it writes as `\ud83d`. Rust has no such thing, so that becomes the
/// character for one that could not be read.
fn read(op: &str, payload: &str) -> Json {
    serde_json::from_str(payload)
        .or_else(|_| {
            let mut whole = String::with_capacity(payload.len());
            let mut rest = payload;

            // `JSON.stringify` writes an escape of this kind for a half alone, not for a pair.
            while let Some(at) = rest.find('\\') {
                let half = matches!(
                    rest.as_bytes().get(at + 1..at + 4),
                    Some([b'u', b'd', b'8'..=b'f'])
                );
                let end = at + if half { 6 } else { 2 };
                let (Some(kept), Some(after)) =
                    (rest.get(..if half { at } else { end }), rest.get(end..))
                else {
                    break;
                };

                whole.push_str(kept);
                whole.extend(half.then_some('\u{fffd}'));
                rest = after;
            }

            serde_json::from_str(&(whole + rest))
        })
        .unwrap_or_else(|error| {
            eprintln!("[host] could not read what {op:?} was given: {error}");
            Json::Null
        })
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
        "frame" => state.effects.push(Effect::Frame),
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
        "showSystemNotification" => state.effects.push(Effect::ShowNotification(payload)),
        "dismissSystemNotification" => state.effects.push(Effect::DismissNotification(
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
        "alert" => state.effects.push(Effect::Alert(payload)),
        "window" => {
            let id = payload["id"].as_u64().unwrap_or(0) as u32;
            let action = payload["action"].as_str().unwrap_or_default();

            match state.windows.get(&id) {
                Some(&window) => state.effects.push(window_effect(window, &payload)),
                // A ref used before the window is open, as in a mount effect.
                None if state.nodes.contains_key(&id) && state.opening > 0 => {
                    state.early.push(payload);
                }
                // The effect that opens it may still be waiting to run.
                None if state.effects.iter().any(
                    |effect| matches!(effect, Effect::OpenWindow(opening) if *opening == id),
                ) =>
                {
                    state.early.push(payload);
                }
                None => eprintln!("[host] {action}: window {id} is not open"),
            }
        }
        // `ref.focus()` and `ref.blur()`.
        "focus" => {
            let focus = payload["focus"].as_bool().unwrap_or(true);

            state.ask(
                payload["id"].as_u64().unwrap_or(0) as u32,
                if focus { Ask::Focus } else { Ask::Blur },
            );
        }
        // `ref.scrollIntoView()`, which the node does when it is next painted, and `ref.scrollTo()`
        // and `ref.scrollBy()`, done here: GPUI keeps the offset inside the content.
        "scroll" => {
            let id = payload["id"].as_u64().unwrap_or(0) as u32;

            if payload["show"].as_bool() == Some(true) {
                state.ask(id, Ask::Show);
            } else if state.nodes.contains_key(&id) {
                // A view that has not been painted yet starts where it is put.
                let scroll = state.scroll(id);
                let now = scroll.offset();
                let to = |axis: &str, now| payload[axis].as_f64().map_or(now, |to| px(-to as f32));

                // `ref.scrollBy()` gives distances, which are from nowhere.
                scroll.go(if payload["by"].as_bool() == Some(true) {
                    now + point(to("x", px(0.)), to("y", px(0.)))
                } else {
                    point(to("x", now.x), to("y", now.y))
                });
            }

            state.touch(id);
        }
        // What the ref of a list does: `scrollTo`, `scrollToItem`, `scrollBy` and `scrollToEnd`.
        "rows" => {
            let id = payload["id"].as_u64().unwrap_or(0) as u32;
            let pixels = |name: &str| px(payload[name].as_f64().unwrap_or(0.) as f32);
            // Half of an odd count is a row too, and JSON has no Infinity, which is the last.
            let index = payload["index"].as_f64().unwrap_or(f64::MAX) as usize;

            match payload["to"].as_str() {
                Some("row") => state.move_rows(id, |rows| rows.go(index, pixels("offset"))),
                Some("tail") => state.move_rows(id, Rows::end),
                Some("by") => {
                    let scroll = state.scroll(id);

                    state.move_rows(id, |_| {
                        scroll.go(scroll.offset() - point(px(0.), pixels("offset")));
                    });
                }
                place => state.move_rows(id, |rows| rows.show(index, place.unwrap_or("nearest"))),
            }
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
            let mut runtime = crate::locale::settings();

            runtime["theme"] = json!(state.theme);
            runtime["platform"] = json!(std::env::consts::OS);
            return Some(runtime);
        }
        // Whether a package draws this, before React has a node made for it.
        "draws" => {
            return Some(json!(
                payload
                    .as_str()
                    .is_some_and(|kind| state.draws.contains_key(kind))
            ));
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
    #[test]
    fn a_window_in_another_opens_after_it() {
        use super::Effect;

        let mut effects = [
            Effect::OpenWindow(9),
            Effect::QuitMode(String::new()),
            Effect::OpenWindow(4),
            Effect::OpenWindow(12),
        ];

        super::outside_in(&mut effects);
        assert!(matches!(
            effects,
            [
                Effect::OpenWindow(4),
                Effect::QuitMode(_),
                Effect::OpenWindow(9),
                Effect::OpenWindow(12),
            ]
        ));
    }

    #[test]
    fn half_an_emoji_does_not_lose_the_rest_of_what_was_sent() {
        let read = |payload: &str| super::read("commit", payload);

        assert_eq!(
            read(r#"["a\ud83d\n","b"]"#),
            super::json!(["a\u{fffd}\n", "b"])
        );
        // These are the characters themselves, and a pair is let be.
        assert_eq!(
            read(r#"["\ud83d","\\ud83d","\\\ude00","😀"]"#),
            super::json!(["\u{fffd}", "\\ud83d", "\\\u{fffd}", "😀"])
        );
        assert!(read("[\\").is_null());
    }

    #[test]
    fn a_picked_file_says_its_name_size_and_type() {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let file = super::picked(&manifest.join("Cargo.toml"));

        assert_eq!(file["name"], "Cargo.toml");
        assert_eq!(file["type"], "text/x-toml");
        assert!(file["size"].as_u64() > Some(0));

        let directory = super::picked(&manifest.join("src"));

        assert_eq!(directory["type"], "inode/directory");
        assert_eq!(directory["size"], 0);
    }

    use super::*;
    use crate::Module;

    #[test]
    fn a_window_is_opened_again_for_what_it_cannot_be_given_later() {
        let window = json!({ "title": "Notes", "width": 800, "titlebarTransparent": false });
        let renamed = json!({ "title": "Other", "width": 800, "titlebarTransparent": false });
        let bare = json!({ "title": "Notes", "width": 800, "titlebarTransparent": true });

        let opened = |props: &Json| opened_with(props.as_object().unwrap());

        // A title is given to the window that is open. A title bar is not.
        assert_eq!(opened(&window), opened(&renamed));
        assert_ne!(opened(&window), opened(&bare));
        assert_eq!(
            opened(&window),
            json!({ "titlebarTransparent": false, "width": 800 })
        );
    }

    #[test]
    fn a_bundle_compiled_ahead_is_bytecode_that_runs() {
        let bytecode = compile("let six = 6; six * 7", "index.js", true).unwrap();

        assert!(Runtime::is_hermes_bytecode(&bytecode));
        assert!(!Runtime::is_hermes_bytecode(b"let six = 6; six * 7"));
        assert!(compile("let = ;", "index.js", false).is_err());

        let runtime = Runtime::new().unwrap();
        let prepared = runtime
            .prepare_javascript_bytes(&bytecode, "index.js")
            .unwrap();
        let answer = runtime.evaluate_prepared_javascript(&prepared).unwrap();

        assert_eq!(answer.as_number(), Some(42.));
    }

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
        let context = Context::new("check", false);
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
