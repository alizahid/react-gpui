//! A window that is on no screen, for tests: what a commit draws in it, pixel by pixel where the
//! system can say, and what JavaScript hears of what is done to it. A package that draws has this
//! for its own tests with the `harness` feature.

use std::{rc::Rc, time::Duration};

use gpui::{
    AnyWindowHandle, App, AppContext, HeadlessAppContext, InputEvent, Modifiers, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, TestAppContext, VisualTestContext,
    point, px, size,
};
use serde_json::{Value as Json, json};

use crate::{
    Context, Factory, Modules,
    host::{Host, HostHandle},
    menu,
    tree::{Ask, ROOT},
    view::RootView,
};

/// The id of the `<Window>`, which what is drawn is put in.
pub const WINDOW: u32 = 1;

/// Has JavaScript keep the events it hears.
const HEARD: &str = "globalThis.heard = [];
    globalThis.__dispatch = (kind, payload) => {
        if (kind === 'event') heard.push(...[JSON.parse(payload)].flat())
    }; ''";

pub struct Harness {
    pub cx: HeadlessAppContext,
    pub(crate) host: Rc<Host>,
    window: AnyWindowHandle,
}

/// The host of an app with these packages built into it, and an empty `<Window>` in its tree.
fn host(modules: &[Factory], cx: &mut App) -> Rc<Host> {
    let context = Context::new("check", false);
    let host = Host::new(&context, modules).unwrap();

    cx.set_global(Modules(context, modules.to_vec()));
    host.start(cx);
    host.run(HEARD);
    // Not by its effect: the window is opened here, where it can be on no screen.
    host.state.borrow_mut().commit(json!([
        ["create", WINDOW, "window"],
        ["props", WINDOW, { "backgroundColor": "#ffffff" }],
        ["append", ROOT, WINDOW],
    ]));
    host.state.borrow_mut().effects.clear();
    cx.set_global(HostHandle(host.clone()));
    menu::init(cx);
    host
}

impl Harness {
    /// A window this big, in pixels, with nothing in it.
    pub fn new(width: f32, height: f32) -> Self {
        Self::with(width, height, &[])
    }

    /// The same, with these packages built into its host.
    pub fn with(width: f32, height: f32, modules: &[Factory]) -> Self {
        let mut cx = HeadlessAppContext::with_platform(
            text_system(),
            std::sync::Arc::new(()),
            gpui_platform::current_headless_renderer,
        );
        let host = cx.update(|cx| host(modules, cx));
        let window = cx
            .open_window(size(px(width), px(height)), |window, cx| {
                // As `opened_with` has a `<Window>` with no props, for a reload to know it by.
                cx.new(|cx| RootView::new(WINDOW, json!({}), window, cx))
            })
            .unwrap()
            .into();

        host.state.borrow_mut().windows.insert(WINDOW, window);

        let mut harness = Self { cx, host, window };

        // The mouse is over the window's corner until it is said to be anywhere else.
        harness.hover(-1., -1.);
        // What a window says of itself as it opens.
        harness.heard();
        harness
    }

    /// Applies a commit, as the reconciler sends one, and draws what it makes.
    pub fn commit(&mut self, commands: Json) {
        self.host.state.borrow_mut().commit(commands);
        self.draw();
    }

    /// Opens another window, for a `<Window>` of this id in the tree, on no screen either.
    pub fn open(&mut self, id: u32, width: f32) -> AnyWindowHandle {
        let window = self
            .cx
            .open_window(size(px(width), px(100.)), |window, cx| {
                cx.new(|cx| RootView::new(id, Json::Null, window, cx))
            })
            .unwrap()
            .into();

        self.host.state.borrow_mut().windows.insert(id, window);
        self.cx.run_until_parked();
        window
    }

    /// Loads the app again as a save does, with a bundle that makes this commit. The window goes
    /// to the first `<Window>` in it, or another takes its place if that asks for something else.
    pub fn reload(&mut self, commands: Json) {
        let folder = std::env::temp_dir().join(format!(
            "react-gpui-reload-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let bundle = folder.join("index.js");
        let commands = Json::String(commands.to_string());

        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(&bundle, format!("{HEARD}; __host('commit', {commands})")).unwrap();
        self.cx
            .update(|cx| crate::load(cx, bundle.to_str().unwrap()))
            .unwrap();
        std::fs::remove_dir_all(&folder).unwrap();
        self.host = self.cx.update(|cx| cx.global::<HostHandle>().0.clone());
        self.cx.run_until_parked();
        self.window = *self.host.state.borrow().windows.values().next().unwrap();
        self.draw();
    }

    /// Draws a frame.
    pub fn draw(&mut self) {
        self.update(|window, cx| {
            window.refresh();
            window.draw(cx).clear(cx);
        });
        self.cx.run_until_parked();
    }

    /// Lets this long go by, in milliseconds, and draws a frame.
    pub fn wait(&mut self, ms: u64) {
        self.cx.advance_clock(Duration::from_millis(ms));
        self.draw();
    }

    pub fn update<R>(&mut self, act: impl FnOnce(&mut gpui::Window, &mut gpui::App) -> R) -> R {
        self.cx
            .update_window(self.window, |_, window, cx| act(window, cx))
            .unwrap()
    }

    /// The colour at a place in the window, in its pixels and not the screen's: `[r, g, b]`.
    /// Nothing where the system has no way to draw off the screen.
    pub fn color(&mut self, x: f32, y: f32) -> Option<[u8; 3]> {
        let scale = self.update(|window, _| window.scale_factor());
        let image = self.cx.capture_screenshot(self.window).ok()?;
        let [r, g, b, _] = image.get_pixel((x * scale) as u32, (y * scale) as u32).0;

        Some([r, g, b])
    }

    /// Does what the system would for this event, and draws what comes of it.
    pub fn input(&mut self, event: impl InputEvent) {
        let event = event.to_platform_input();

        self.update(|window, cx| {
            window.dispatch_event(event, cx);
        });
        self.draw();
    }

    pub fn hover(&mut self, x: f32, y: f32) {
        self.input(MouseMoveEvent {
            position: at(x, y),
            modifiers: Modifiers::default(),
            pressed_button: None,
        });
    }

    pub fn press(&mut self, x: f32, y: f32, button: MouseButton) {
        self.input(MouseDownEvent {
            position: at(x, y),
            modifiers: Modifiers::default(),
            button,
            click_count: 1,
            first_mouse: false,
        });
        self.input(MouseUpEvent {
            position: at(x, y),
            modifiers: Modifiers::default(),
            button,
            click_count: 1,
        });
    }

    /// Presses a key, `a` or `shift-tab`, and lets it go.
    pub fn key(&mut self, key: &'static str) {
        let keystroke = gpui::Keystroke::parse(key).unwrap();

        self.update(|window, cx| {
            window.dispatch_keystroke(keystroke.clone(), cx);
        });
        self.draw();
        self.input(gpui::KeyUpEvent { keystroke });
    }

    /// Makes it the window in front, which is the one with the keyboard.
    pub fn activate(&mut self) {
        self.update(|window, _| window.activate_window());
        self.cx.run_until_parked();
        // GPUI asks where the mouse is again, which here is the corner.
        self.hover(-1., -1.);
        self.heard();
    }

    /// Does what a ref's method does, or anything else JavaScript can ask of the host.
    pub fn call(&mut self, op: &str, payload: Json) {
        let payload = Json::String(payload.to_string());

        self.host.run(&format!("__host('{op}', {payload}); ''"));
        // What JavaScript asks for is done once it returns.
        self.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
        self.draw();
    }

    /// Runs some JavaScript in the app, and gives the string it comes to.
    pub fn run(&mut self, source: &str) -> String {
        self.host.run(source)
    }

    /// The events JavaScript has heard since it was last asked.
    pub fn heard(&mut self) -> Vec<Json> {
        serde_json::from_str(&self.host.run("JSON.stringify(heard.splice(0))")).unwrap()
    }
}

/// What a screen reader is told of a window with this commit in it, once the keyboard is in the
/// node `focus`: GPUI's own account of it, for a person to read.
pub fn spoken(modules: &[Factory], commit: Json, focus: u32) -> Json {
    spoken_after(modules, commit, |host, _| {
        (host.state.borrow().wanted.borrow_mut()).push((focus, Ask::Focus));
    })
}

/// The same, once this has been done in the window, with a screen reader on.
pub(crate) fn spoken_after(
    modules: &[Factory],
    commit: Json,
    act: impl FnOnce(&Host, &mut VisualTestContext),
) -> Json {
    let mut cx = TestAppContext::single();
    let host = cx.update(|cx| host(modules, cx));

    host.state.borrow_mut().commit(commit);

    let (_, cx) = cx.add_window_view(|window, cx| RootView::new(WINDOW, json!({}), window, cx));
    let window = cx.update(|window, _| window.window_handle());

    host.state.borrow_mut().windows.insert(WINDOW, window);
    cx.simulate_accessibility_activation();
    act(&host, cx);

    for _ in 0..2 {
        frame(cx);
    }

    let tree = cx.update(|window, _| window.debug_a11y_tree_json());

    serde_json::from_str(&tree.unwrap()).unwrap()
}

/// Draws a frame, after what was to be done before it.
pub(crate) fn frame(cx: &mut VisualTestContext) {
    cx.update(|window, cx| {
        window.simulate_next_frame(cx);
        window.refresh();
        window.draw(cx).clear(cx);
    });
    cx.run_until_parked();
}

#[cfg(target_os = "macos")]
fn text_system() -> std::sync::Arc<dyn gpui::PlatformTextSystem> {
    std::sync::Arc::new(gpui_platform_apple::AppleTextSystem::new())
}

#[cfg(not(target_os = "macos"))]
fn text_system() -> std::sync::Arc<dyn gpui::PlatformTextSystem> {
    gpui_platform::current_platform(true).text_system()
}

pub fn at(x: f32, y: f32) -> Point<Pixels> {
    point(px(x), px(y))
}

#[test]
fn a_view_is_drawn_and_hears_a_click() {
    let mut window = Harness::new(100., 100.);

    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, {
            "events": ["click"],
            "style": [
                { "d": {
                    "size": { "width": "50px", "height": "50px" },
                    "background": "#ff0000",
                } },
                { "s": "hover", "d": { "background": "#0000ff" } },
            ],
        }],
        ["append", WINDOW, 2],
    ]));

    if let Some(color) = window.color(25., 25.) {
        assert_eq!(color, [255, 0, 0]);
        assert_eq!(window.color(75., 75.), Some([255, 255, 255]));
        window.hover(25., 25.);
        assert_eq!(window.color(25., 25.), Some([0, 0, 255]));
    }

    window.press(25., 25., MouseButton::Left);
    window.press(75., 75., MouseButton::Left);

    let heard = window.heard();

    assert_eq!(heard.len(), 1, "{heard:?}");
    assert_eq!(heard[0]["id"], 2);
    assert_eq!(heard[0]["type"], "click");
}

#[test]
fn the_pointer_is_over_nothing_once_it_has_left_the_window() {
    let mut window = Harness::new(100., 100.);

    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, {
            "events": ["mouseLeave"],
            "style": [
                { "d": { "size": { "width": "50px", "height": "50px" }, "background": "#ff0000" } },
                { "s": "hover", "d": { "background": "#0000ff" } },
            ],
        }],
        ["append", WINDOW, 2],
    ]));
    window.hover(5., 25.);
    // The system says so with no last move.
    window.input(gpui::MouseExitEvent {
        position: at(-5., 25.),
        ..Default::default()
    });

    if let Some(color) = window.color(25., 25.) {
        assert_eq!(color, [255, 0, 0]);
    }

    assert_eq!(window.heard().last().unwrap()["type"], "mouseLeave");
}

#[test]
fn a_frame_is_told_of_once_as_it_begins_or_after_a_while_without_one() {
    let mut window = Harness::new(100., 100.);
    let ask = |window: &mut Harness| {
        window.host.run("__host('frame', 'null'); ''");
        // What JavaScript asks for is done once it returns.
        window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
        window.cx.run_until_parked();
    };
    let told = |window: &Harness| window.host.run("String(frames)");

    window.host.run(
        "globalThis.frames = 0;
         globalThis.__dispatch = (kind) => { frames += kind === 'frame' }; ''",
    );

    ask(&mut window);
    assert_eq!(told(&window), "0");
    window.update(|window, cx| window.simulate_next_frame(cx));
    assert_eq!(told(&window), "1");
    window.wait(1000);
    assert_eq!(told(&window), "1");

    ask(&mut window);
    window.wait(1000);
    assert_eq!(told(&window), "2");
}

#[test]
fn a_window_that_is_not_seen_is_asked_for_one_frame_and_no_more() {
    let mut window = Harness::new(100., 100.);
    // Given no frames below, as the system gives none to a window behind another.
    let hidden: AnyWindowHandle = window
        .cx
        .open_window(size(px(100.), px(100.)), |window, cx| {
            cx.new(|cx| RootView::new(WINDOW + 1, Json::Null, window, cx))
        })
        .unwrap()
        .into();

    window
        .host
        .state
        .borrow_mut()
        .windows
        .insert(WINDOW + 1, hidden);
    window.host.run(
        "globalThis.frames = 0;
         globalThis.__dispatch = (kind) => {
             if (kind === 'frame') { frames += 1; __host('frame', 'null') }
         };
         __host('frame', 'null'); ''",
    );
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));

    for _ in 0..10 {
        window.cx.run_until_parked();
        window.update(|window, cx| window.simulate_next_frame(cx));
    }

    assert_eq!(window.host.run("String(frames)"), "10");
    window.cx.run_until_parked();

    let kept = window
        .cx
        .update_window(hidden, |_, window, cx| window.simulate_next_frame(cx))
        .unwrap();

    // The one it has is for whichever frame is asked for by the time it is seen.
    assert_eq!(kept, 1);
    assert_eq!(window.host.run("String(frames)"), "11");
}

#[test]
fn an_animation_goes_from_one_style_to_the_next() {
    let mut window = Harness::new(100., 100.);
    let run = |from: &str, to: &str| {
        json!({
            "duration": 1000,
            "from": { "background": from },
            "to": { "background": to },
        })
    };

    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, {
            "style": [{ "d": { "size": { "width": "50px", "height": "50px" } } }],
            "animation": [run("#ff0000", "#0000ff"), run("#0000ff", "#00ff00")],
        }],
        ["append", WINDOW, 2],
    ]));

    if let Some(color) = window.color(25., 25.) {
        assert_eq!(color, [255, 0, 0]);
        window.wait(500);
        assert_eq!(window.color(25., 25.), Some([128, 0, 128]));
        // The next run starts with the first frame that is past this one's end.
        window.wait(501);
        assert_eq!(window.color(25., 25.), Some([0, 0, 255]));
        window.wait(500);
        assert_eq!(window.color(25., 25.), Some([0, 128, 128]));
        window.wait(1000);
        assert_eq!(window.color(25., 25.), Some([0, 255, 0]));
    }
}

#[test]
fn a_style_can_follow_what_a_component_is_in() {
    let mut window = Harness::new(100., 100.);
    let props = |checked: bool| {
        json!({
            "checked": checked,
            "style": [
                { "d": {
                    "size": { "width": "50px", "height": "50px" },
                    "background": "#ff0000",
                } },
                { "is": ["checked"], "d": { "background": "#00ff00" } },
                { "is": ["checked"], "s": "hover", "d": { "background": "#0000ff" } },
                { "is": ["checked", "open"], "d": { "background": "#000000" } },
                // From a newer JavaScript than this host.
                { "s": "unheardOf", "d": { "background": "#000000" } },
            ],
        })
    };

    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, props(false)],
        ["append", WINDOW, 2],
    ]));

    if let Some(color) = window.color(25., 25.) {
        assert_eq!(color, [255, 0, 0]);
        window.hover(25., 25.);
        assert_eq!(window.color(25., 25.), Some([255, 0, 0]));
        window.commit(json!([["props", 2, props(true)]]));
        assert_eq!(window.color(25., 25.), Some([0, 0, 255]));
        window.hover(75., 75.);
        assert_eq!(window.color(25., 25.), Some([0, 255, 0]));
    }
}

#[test]
fn a_view_knows_the_keyboard_is_inside_it() {
    let mut window = Harness::new(100., 100.);
    let square = |size: &str, color: &str| json!({ "size": { "width": size, "height": size }, "background": color });
    let mut commands = Vec::new();

    // Two that take it, each in a view of its own, the second under the first.
    for (outer, inner) in [(2, 3), (4, 5)] {
        commands.extend([
            json!(["create", outer, "view"]),
            json!(["props", outer, { "style": [
                { "d": square("50px", "#ff0000") },
                { "s": "focusWithin", "d": { "background": "#0000ff" } },
            ] }]),
            json!(["create", inner, "view"]),
            json!(["props", inner, { "focusable": true, "style": [
                { "d": square("10px", "#ff0000") },
                { "s": "focusWithin", "d": { "background": "#ffffff" } },
                { "s": "focus", "d": { "background": "#00ff00" } },
            ] }]),
            json!(["append", outer, inner]),
            json!(["append", WINDOW, outer]),
        ]);
    }

    window.commit(Json::Array(commands));

    let (red, blue) = (Some([255, 0, 0]), Some([0, 0, 255]));
    let colors = |window: &mut Harness| [window.color(25., 25.), window.color(25., 75.)];

    if colors(&mut window) == [None, None] {
        return;
    }

    assert_eq!(colors(&mut window), [red, red]);
    window.press(5., 5., MouseButton::Left);
    assert_eq!(colors(&mut window), [blue, red]);
    // It has the keyboard itself, which goes over having it inside.
    assert_eq!(window.color(5., 5.), Some([0, 255, 0]));
    // JavaScript gives it to the other, which is built after the view that loses it.
    window
        .host
        .run("__host('focus', JSON.stringify({ id: 5, focus: true })); ''");
    window.draw();
    assert_eq!(colors(&mut window), [red, blue]);
    // Nothing that takes it.
    window.press(75., 75., MouseButton::Left);
    assert_eq!(colors(&mut window), [red, red]);
}

#[test]
fn a_packages_keys_outlive_the_menus_and_a_reload_binds_them_once() {
    use gpui::{Action, KeyBinding, actions};

    actions!(check, [Ping]);

    struct Keys;

    impl crate::Module for Keys {
        fn name(&self) -> &'static str {
            "keys"
        }

        fn start(&mut self, cx: &mut gpui::App) {
            cx.bind_keys([
                KeyBinding::new("ctrl-insert", crate::edit::Copy, None),
                KeyBinding::new("cmd-j", Ping, None),
            ]);
        }
    }

    /// How many keys the package has bound, and how many the menus have.
    fn bound(window: &mut Harness) -> (usize, usize) {
        window.update(|_, cx| {
            let keys = cx.key_bindings();
            let keys = keys.borrow();
            let (theirs, ours): (Vec<_>, Vec<_>) = keys
                .bindings()
                .partition(|binding| binding.action().name() == Ping.name());

            (theirs.len(), ours.len())
        })
    }

    // The menu shows the first, which is the one it bound.
    let copies = |window: &mut Harness| -> Vec<String> {
        window.update(|_, cx| {
            cx.key_bindings()
                .borrow()
                .bindings_for_action(&crate::edit::Copy)
                .map(|binding| binding.keystrokes()[0].inner().key.clone())
                .collect()
        })
    };

    let mut window = Harness::with(100., 100., &[|_| Box::new(Keys)]);
    let (theirs, ours) = bound(&mut window);

    assert_eq!(copies(&mut window), ["c", "insert"]);

    assert_eq!(theirs, 1);
    window.commit(json!([
        ["create", 2, "menubar"],
        ["create", 3, "menu"],
        ["props", 3, { "label": "Go" }],
        ["create", 4, "menuitem"],
        ["props", 4, { "label": "Back", "shortcut": "cmd-b" }],
        ["append", 3, 4],
        ["append", 2, 3],
        ["append", ROOT, 2],
    ]));
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
    assert_eq!(bound(&mut window), (1, ours + 1));
    assert_eq!(copies(&mut window), ["c", "insert"]);

    // The app that is loaded has no menu.
    window.reload(json!([
        ["create", 7, "window"],
        ["props", 7, {}],
        ["append", ROOT, 7]
    ]));
    assert_eq!(bound(&mut window), (1, ours));
}

#[test]
fn a_time_is_as_long_as_it_can_be_and_no_longer() {
    let mut window = Harness::new(100., 100.);

    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, { "animation": { "duration": 1e30, "from": {}, "to": {} } }],
        ["append", WINDOW, 2],
    ]));
    window.call("timer", json!({ "id": 1, "ms": f64::MAX }));
    window.wait(1000);
    assert!(window.heard().is_empty());
}

#[test]
fn a_disabled_menu_item_leaves_its_key_to_what_has_the_keyboard() {
    let mut window = Harness::new(100., 100.);

    window.activate();
    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, { "events": ["keyDown"], "focusable": true }],
        ["append", WINDOW, 2],
        ["create", 3, "menubar"],
        ["create", 4, "menu"],
        ["props", 4, { "label": "Row" }],
        ["create", 5, "menuitem"],
        ["props", 5, { "label": "Delete", "shortcut": "backspace", "disabled": true }],
        ["append", 4, 5],
        ["append", 3, 4],
        ["append", ROOT, 3],
    ]));
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
    window.key("tab");
    window.key("backspace");

    let heard = window.heard();

    assert_eq!(heard.last().unwrap()["key"], "backspace", "{heard:?}");

    // The same for an item in a menu that is disabled.
    window.commit(json!([
        ["props", 4, { "label": "Row", "disabled": true }],
        ["props", 5, { "label": "Delete", "shortcut": "backspace", "events": ["click"] }],
    ]));
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
    window.key("backspace");

    let heard = window.heard();

    assert_eq!(heard.last().unwrap()["key"], "backspace", "{heard:?}");
}

#[test]
fn a_key_the_app_has_an_item_for_is_not_the_hosts_own_menus() {
    let mut window = Harness::new(100., 100.);
    let bound = |window: &mut Harness, key: &'static str| {
        let key = gpui::Keystroke::parse(key).unwrap();

        window.update(|_, cx| {
            cx.key_bindings()
                .borrow()
                .bindings()
                .filter(|binding| *binding.keystrokes()[0].inner() == key)
                .map(|binding| binding.action().boxed_clone())
                .collect::<Vec<_>>()
        })
    };
    let names = |actions: &[Box<dyn gpui::Action>]| -> Vec<_> {
        actions.iter().map(|action| action.name()).collect()
    };

    window.commit(json!([
        ["create", 3, "menubar"],
        ["create", 4, "menu"],
        ["props", 4, { "label": "File" }],
        ["create", 5, "menuitem"],
        ["props", 5, { "label": "Quit", "shortcut": "cmd-q", "disabled": true }],
        ["create", 6, "menuitem"],
        ["props", 6, { "label": "Close Tab", "shortcut": "cmd-w", "events": ["click"] }],
        ["append", 4, 5],
        ["append", 4, 6],
        ["append", 3, 4],
        ["append", ROOT, 3],
    ]));
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));

    let quit = bound(&mut window, "cmd-q");

    assert_eq!(names(&quit), ["react_gpui::Disabled"]);
    // What macOS asks to know whether to grey it out.
    assert!(!window.update(|_, cx| cx.is_action_available(&*quit[0])));
    assert_eq!(names(&bound(&mut window, "cmd-w")), ["react_gpui::Click"]);
    // The window is still there, and the item is what heard it.
    window.key("cmd-w");
    assert_eq!(window.heard().last().unwrap()["type"], "click");
}

#[test]
fn a_view_is_told_the_keyboard_has_gone_before_another_is_told_it_has_come() {
    let mut window = Harness::new(100., 100.);
    let events = json!(["focus", "blur"]);
    let types = |window: &mut Harness| -> Vec<String> {
        window
            .heard()
            .iter()
            .map(|event| format!("{} {}", event["id"], event["type"].as_str().unwrap()))
            .collect()
    };

    window.activate();
    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, { "events": events, "focusable": true }],
        ["append", WINDOW, 2],
        ["create", 3, "view"],
        ["props", 3, { "events": events, "focusable": true }],
        ["append", WINDOW, 3],
    ]));
    window.key("tab");
    window.key("tab");
    assert_eq!(types(&mut window), ["2 focus", "2 blur", "3 focus"]);
    window.key("shift-tab");
    assert_eq!(types(&mut window), ["3 blur", "2 focus"]);
}

/// What a frame and a commit cost, for a window with a lot in it. It checks nothing:
///
/// ```sh
/// cargo test --release -p react-gpui --lib -- --ignored --nocapture what_a_frame_costs
/// ```
#[test]
#[ignore = "a benchmark"]
fn what_a_frame_costs() {
    use std::time::Instant;

    const TIMES: u32 = 100;

    /// The quickest of this many goes, in milliseconds: the others had more of what else the
    /// computer was doing in them.
    fn took(mut act: impl FnMut()) -> f64 {
        (0..TIMES)
            .map(|_| {
                let started = Instant::now();

                act();
                started.elapsed().as_secs_f64() * 1000.
            })
            .fold(f64::INFINITY, f64::min)
    }

    /// Commands for `count` of what `each` makes, given an id with room for ten after it.
    fn many(count: u32, each: impl Fn(u32) -> Vec<Json>) -> Json {
        (0..count).flat_map(|n| each(100 + n * 10)).collect()
    }

    let row = |id: u32| {
        vec![
            json!(["create", id, "view"]),
            json!(["props", id, {
                "events": ["click"],
                "focusable": true,
                "style": [
                    { "d": {
                        "flex_direction": "Row",
                        "size": { "height": "24px" },
                        "gap": { "width": "8px", "height": "8px" },
                        "padding": { "left": "8px", "right": "8px" },
                        "background": "#ffffff",
                    } },
                    { "s": "hover", "d": { "background": "#eeeeee" } },
                ],
            }]),
            json!(["create", id + 1, "paragraph"]),
            json!(["props", id + 1, { "style": [{ "d": { "text": { "color": "#111111", "font_size": "13px" } } }] }]),
            json!(["create", id + 2, "raw"]),
            json!(["text", id + 2, format!("Row {id}")]),
            json!(["append", id + 1, id + 2]),
            json!(["append", id, id + 1]),
            json!(["create", id + 3, "view"]),
            json!(["props", id + 3, { "style": [{ "d": { "size": { "width": "12px", "height": "12px" }, "background": "#3366ff" } }] }]),
            json!(["append", id, id + 3]),
            json!(["append", WINDOW, id]),
        ]
    };
    let icon = |id: u32| {
        vec![
            json!(["create", id, "svg"]),
            json!(["props", id, { "viewBox": "0 0 24 24", "stroke": "currentColor", "fill": "none", "strokeWidth": 2, "style": [{ "d": { "size": { "width": "16px", "height": "16px" } } }] }]),
            json!(["create", id + 1, "path"]),
            json!(["props", id + 1, { "d": "M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" }]),
            json!(["append", id, id + 1]),
            json!(["append", WINDOW, id]),
        ]
    };
    let moving = |id: u32| {
        vec![
            json!(["create", id, "view"]),
            json!(["props", id, {
                "style": [{ "d": { "size": { "width": "16px", "height": "4px" } } }],
                "animation": {
                    "duration": 1000,
                    "repeat": true,
                    "from": { "opacity": 0, "background": "#ff0000", "size": { "width": "10px" } },
                    "to": { "opacity": 1, "background": "#0000ff", "size": { "width": "90px" } },
                },
            }]),
            json!(["append", WINDOW, id]),
        ]
    };

    for (name, count, commands) in [
        ("rows", 2000, many(2000, row)),
        ("icons", 1000, many(1000, icon)),
        ("animations", 1000, many(1000, moving)),
    ] {
        let mut window = Harness::new(1200., 800.);
        let started = Instant::now();

        window.host.state.borrow_mut().commit(commands);

        let mounted = started.elapsed().as_secs_f64() * 1000.;

        window.draw();

        let drawn = took(|| {
            window.update(|window, cx| {
                window.refresh();
                window.draw(cx).clear(cx);
            })
        });
        let changed = took(|| {
            window.host.state.borrow_mut().touch(WINDOW);
            window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
        });

        println!(
            "{count} {name}: mount {mounted:.2} ms, frame {drawn:.2} ms, commit {changed:.2} ms"
        );
    }
}

#[test]
fn an_image_with_a_label_is_in_what_a_screen_reader_is_told() {
    let image = |id: u32, props: Json| {
        [
            json!(["create", id, "image"]),
            json!(["props", id, props]),
            json!(["append", WINDOW, id]),
        ]
    };
    let commit = [
        image(2, json!({ "src": "a.png", "aria-label": "A cat" })),
        image(
            3,
            json!({ "src": "a.png", "aria-label": "Open", "events": ["click"] }),
        ),
        image(4, json!({ "src": "a.png" })),
    ];
    let read = spoken(&[], commit.concat().into(), 1);
    let mut told: Vec<_> = read["nodes"]
        .as_object()
        .unwrap()
        .values()
        .filter_map(|node| {
            Some(format!(
                "{} {}",
                node["aria"]["role"],
                node["aria"].get("label")?
            ))
        })
        .collect();

    told.sort();
    assert_eq!(told, [r#""Button" "Open""#, r#""Image" "A cat""#], "{read}");
}

#[test]
fn a_view_that_says_whether_it_is_open_is_opened_and_closed_by_a_screen_reader() {
    for (props, wanted) in [
        (
            json!({ "aria-expanded": false, "events": ["click"] }),
            Some("Expand"),
        ),
        (
            json!({ "aria-expanded": true, "events": ["click"] }),
            Some("Collapse"),
        ),
        (json!({ "aria-expanded": true }), None),
        (json!({ "events": ["click"] }), None),
    ] {
        let read = spoken(
            &[],
            json!([
                ["create", 2, "view"],
                ["props", 2, props],
                ["append", WINDOW, 2],
            ]),
            1,
        );
        let offered: Vec<_> = (read["nodes"].as_object().unwrap().values())
            .flat_map(|node| node["aria"]["on_action"].as_array().into_iter().flatten())
            .filter_map(Json::as_str)
            .filter(|action| ["Expand", "Collapse"].contains(action))
            .collect();

        assert_eq!(offered, Vec::from_iter(wanted), "{read}");
    }
}

#[test]
fn what_a_style_hides_is_not_come_to_by_tab_or_a_screen_reader() {
    let none = json!({ "d": { "display": "None" } });
    let hidden = json!({ "d": { "visibility": "Hidden" } });
    // A button, and another in it.
    let button = |id: u32, style: &[&Json]| {
        let button = |id: u32, style: &[&Json]| {
            json!(["props", id, {
                "aria-label": id.to_string(),
                "events": ["click", "focus"],
                "focusable": true,
                "style": style,
            }])
        };

        [
            json!(["create", id, "view"]),
            button(id, style),
            json!(["append", WINDOW, id]),
            json!(["create", id + 1, "view"]),
            button(id + 1, &[]),
            json!(["append", id, id + 1]),
        ]
    };
    let commit: Json = [
        button(10, &[&none]),
        button(20, &[&hidden]),
        button(30, &[&none, &json!({ "d": { "display": "Flex" } })]),
        button(
            40,
            &[&none, &json!({ "w": 5000, "d": { "display": "Flex" } })],
        ),
        // These may show at any time.
        button(
            50,
            &[
                &none,
                &json!({ "s": "groupHover", "d": { "display": "Flex" } }),
            ],
        ),
        button(
            60,
            &[
                &hidden,
                &json!({ "s": "hover", "d": { "visibility": "Visible" } }),
            ],
        ),
    ]
    .concat()
    .into();
    let mut window = Harness::new(100., 100.);

    window.commit(commit.clone());
    window.activate();

    for _ in 0..4 {
        window.key("tab");
    }

    let heard = window.heard();
    let stops: Vec<_> = (heard.iter())
        .filter(|event| event["type"] == "focus")
        .map(|event| event["id"].as_u64().unwrap())
        .collect();

    assert_eq!(stops, [30, 31, 50, 30], "{heard:?}");

    let mut all = commit.as_array().unwrap().clone();

    // What is in this one is hidden with it, so it is told of though it says nothing.
    all.extend([
        json!(["create", 70, "view"]),
        json!(["props", 70, { "style": [hidden] }]),
        json!(["append", WINDOW, 70]),
    ]);

    let read = spoken(&[], all.into(), 31);
    let mut told: Vec<_> = read["nodes"]
        .as_object()
        .unwrap()
        .values()
        .filter_map(|node| node["element_id"].as_str())
        .collect();

    told.sort_unstable();
    assert_eq!(
        told,
        [20, 21, 30, 31, 50, 60, 61, 70].map(|id| format!("Integer({id})"))
    );
}

/// GPUI has no way for a test to be the screen reader, so this does what its listeners do.
#[test]
fn a_screen_reader_brings_what_it_is_at_into_view_and_presses_it_there() {
    let place = |kind: &str, focusable: bool| {
        let mut window = Harness::new(100., 100.);
        let of = |height: &str, color: &str| json!({ "flex_shrink": 0, "size": { "height": height }, "background": color });

        window.commit(json!([
            ["create", 2, "view"],
            ["props", 2, { "style": [{ "d": {
                "size": { "height": "100px" },
                "overflow": { "y": "Scroll" },
            } }] }],
            ["append", WINDOW, 2],
            ["create", 3, "view"],
            ["props", 3, { "events": ["click"], "style": [{ "d": of("500px", "#ff0000") }] }],
            ["append", 2, 3],
            ["create", 4, kind],
            ["props", 4, {
                "events": ["click", "focus"],
                "focusable": focusable,
                "style": [{ "d": of("20px", "#0000ff") }],
            }],
            ["append", 2, 4],
        ]));
        window.activate();
        window
    };
    let types = |window: &mut Harness| {
        window.draw();
        window.draw();

        let heard = window.heard();
        let types = (heard.iter()).map(|event| format!("{} {}", event["type"], event["id"]));

        types.collect::<Vec<_>>()
    };
    let blue = Some([0, 0, 255]);

    for kind in ["view", "paragraph", "image", "svg"] {
        let mut window = place(kind, false);

        window.update(|_, cx| crate::host::ask(cx, 4, Ask::Show));
        assert_eq!(types(&mut window), [""; 0], "{kind}");
        assert!([None, blue].contains(&window.color(50., 90.)), "{kind}");
    }

    let mut window = place("view", true);

    window.update(|_, cx| crate::host::ask(cx, 4, Ask::Focus));
    assert_eq!(types(&mut window), [r#""focus" 4"#]);
    assert!([None, blue].contains(&window.color(50., 90.)));

    let mut window = place("view", true);

    window.update(|window, cx| crate::view::press(4, window, cx));
    assert_eq!(types(&mut window), [r#""click" 4"#, r#""focus" 4"#]);
    assert!([None, blue].contains(&window.color(50., 90.)));

    // One that does not take the keyboard is pressed as well.
    let mut window = place("view", false);

    window.update(|window, cx| crate::view::press(4, window, cx));
    assert_eq!(types(&mut window), [r#""click" 4"#]);
}

#[test]
fn an_image_in_its_src_is_told_of_once_it_is_loaded() {
    let gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    let props = |src: &str| json!(["props", 2, { "src": src, "events": ["load"] }]);
    let mut window = Harness::new(100., 100.);

    window.commit(json!([
        ["create", 2, "image"],
        props(gif),
        ["append", WINDOW, 2]
    ]));
    window.draw();

    let heard = window.heard();

    assert_eq!(heard.len(), 1, "{heard:?}");
    assert_eq!(heard[0]["type"], "load");
    assert_eq!(heard[0]["width"], 1);

    // Once for each: not for the same one in new props, and again for one that is back.
    window.commit(json!([props(gif)]));
    window.draw();
    assert_eq!(window.heard(), [Json::Null; 0]);
    window.commit(json!([props("none.gif"), props(gif)]));
    window.draw();
    assert_eq!(window.heard().len(), 1);

    // An SVG 4 by 2, which GPUI draws at 8 by 4.
    window.commit(json!([props(
        "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0IiBoZWlnaHQ9IjIiLz4="
    )]));
    window.draw();
    assert_eq!(window.heard()[0]["width"], 4);
}

/// Props with a style of this size and colour.
#[cfg(test)]
fn square(side: f32, color: &str) -> Json {
    let side = format!("{side}px");

    json!({ "style": [{ "d": {
        "size": { "width": side, "height": side },
        "flex_shrink": 0.0,
        "background": color,
    } }] })
}

/// Presses on a view at the top left and pulls it to 60, 60.
#[cfg(test)]
fn pull(window: &mut Harness) {
    window.input(MouseDownEvent {
        position: at(5., 5.),
        click_count: 1,
        ..MouseDownEvent::default()
    });

    for to in [20., 60.] {
        window.input(MouseMoveEvent {
            position: at(to, to),
            pressed_button: Some(MouseButton::Left),
            ..MouseMoveEvent::default()
        });
    }
}

#[test]
fn what_is_dragged_shows_its_preview_at_the_pointer_or_nothing() {
    for preview in [true, false] {
        let mut window = Harness::new(100., 100.);
        let mut props = square(30., "#ff0000");

        props["drag"] = json!(true);
        window.commit(json!([
            ["create", 2, "view"],
            ["props", 2, props],
            ["append", WINDOW, 2],
        ]));

        if preview {
            window.commit(json!([
                ["create", 3, "preview"],
                ["create", 4, "view"],
                ["props", 4, square(20., "#0000ff")],
                ["append", 3, 4],
                ["append", 2, 3],
            ]));
        }

        if window.color(5., 5.).is_none() {
            return;
        }

        assert_eq!(window.color(50., 50.), Some([255; 3]));
        pull(&mut window);
        // It is where it was, and what is dragged is where the pointer has it.
        assert_eq!(window.color(5., 5.), Some([255, 0, 0]));
        assert_eq!(
            window.color(50., 50.),
            Some(if preview { [0, 0, 255] } else { [255; 3] })
        );
    }
}

#[test]
fn a_drag_is_told_to_be_over_and_escape_ends_it_and_does_nothing_else() {
    for (escape, dropped, told) in [
        (false, true, vec!["dragStart", "drop", "dragEnd"]),
        (false, false, vec!["dragStart", "dragEnd"]),
        (true, true, vec!["dragStart", "dragEnd"]),
    ] {
        let mut window = Harness::new(100., 100.);
        let mut source = square(20., "#ff0000");
        let mut target = square(80., "#0000ff");

        source["drag"] = json!(true);
        source["focusable"] = json!(true);
        source["events"] = json!(["keyDown"]);
        target["events"] = json!(if dropped { vec!["drop"] } else { vec![] });
        window.commit(json!([
            ["create", 2, "view"],
            ["props", 2, source],
            ["create", 3, "view"],
            ["props", 3, target],
            ["append", WINDOW, 2],
            ["append", WINDOW, 3],
        ]));
        pull(&mut window);

        if escape {
            window.key("escape");
        }

        window.input(MouseUpEvent {
            position: at(60., 60.),
            ..MouseUpEvent::default()
        });

        let heard = window.heard();
        let types: Vec<_> = heard.iter().map(|event| &event["type"]).collect();

        assert_eq!(types, told, "{escape} {dropped}");
        assert_eq!(heard.last().unwrap()["id"], 2);
        // With no drag on, it is a key as any other.
        window.key("escape");
        assert_eq!(window.heard()[0]["type"], "keyDown");
    }
}

#[test]
fn a_window_comes_to_the_front_and_says_it_has_closed() {
    let mut window = Harness::new(100., 100.);

    // As an app does when it starts.
    window.cx.update(|cx| {
        cx.on_window_closed(|cx, id| {
            // The one that is on its way by then is open: an app may quit with its last.
            assert_eq!(cx.windows().len(), 2);
            crate::host::closed(cx, id);
        })
        .detach();
    });

    let front = |window: &mut Harness| {
        let front = window.cx.update(|cx| cx.active_window()).unwrap();
        let state = window.host.state.borrow();

        *state
            .windows
            .iter()
            .find(|(_, its)| **its == front)
            .unwrap()
            .0
    };

    // One that is still opening does what it is asked once it is open.
    window.commit(json!([["create", 2, "window"], ["append", ROOT, 2]]));
    window.call("window", json!({ "id": 2, "action": "focus" }));
    assert_eq!(front(&mut window), 2);
    window.activate();
    assert_eq!(front(&mut window), WINDOW);
    window.call("window", json!({ "id": 2, "action": "focus" }));
    assert_eq!(front(&mut window), 2);

    window.commit(json!([["create", 3, "window"], ["append", ROOT, 3]]));
    window.heard();
    window.call("window", json!({ "id": 2, "action": "close" }));
    assert!(
        window
            .heard()
            .contains(&json!({ "id": 2, "type": "close" }))
    );
    assert!(!window.host.state.borrow().windows.contains_key(&2));
}

#[test]
fn a_drag_of_files_that_leaves_the_window_is_over_when_the_system_says_so() {
    use gpui::{ExternalPaths, FileDropEvent};

    let mut window = Harness::new(100., 100.);
    let mut source = square(20., "#ff0000");

    source["dragFiles"] = json!(["a.txt"]);
    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, source],
        ["append", WINDOW, 2],
    ]));
    pull(&mut window);
    window.heard();
    window.update(|window, cx| {
        let out = MouseMoveEvent {
            position: at(-5., 5.),
            pressed_button: Some(MouseButton::Left),
            ..MouseMoveEvent::default()
        };

        window.dispatch_event(out.to_platform_input(), cx);
        // GPUI's window for tests asks for the files, but has no system to give the drag to.
        cx.stop_active_drag(window);
    });
    window.draw();

    // It may come back, and go again.
    window.input(FileDropEvent::Entered {
        position: at(5., 5.),
        paths: ExternalPaths::default(),
    });
    window.input(FileDropEvent::Exited);
    assert_eq!(window.heard(), [Json::Null; 0]);

    window.input(FileDropEvent::Ended);
    assert_eq!(window.heard(), [json!({ "id": 2, "type": "dragEnd" })]);
}

#[test]
fn what_is_over_the_window_is_drawn_in_a_tooltip_and_a_drag_preview_that_still_drops() {
    for shown in ["tooltip", "preview"] {
        for (kind, more) in [("view", json!({ "deferred": 1 })), ("anchored", json!({}))] {
            let mut window = Harness::new(100., 100.);
            let mut props = square(30., "#ff0000");
            let mut around = square(100., "#ffffff");
            // Under the pointer too, once it is dragged.
            let mut over = square(30., "#00ff00");

            props["drag"] = json!(true);
            around["events"] = json!(["drop"]);
            over.as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            window.commit(json!([
                ["create", 2, "view"],
                ["props", 2, props],
                ["create", 3, shown],
                ["create", 4, "view"],
                ["props", 4, square(20., "#0000ff")],
                ["create", 5, kind],
                ["props", 5, over],
                ["append", 4, 5],
                ["append", 3, 4],
                ["append", 2, 3],
                ["create", 6, "view"],
                ["props", 6, around],
                ["append", 6, 2],
                ["append", WINDOW, 6],
            ]));

            if shown == "preview" {
                pull(&mut window);
            } else {
                window.hover(5., 5.);
                window.wait(1000);
            }

            if window.color(5., 5.).is_some() {
                let drawn = (0..100).any(|at| {
                    let at = at as f32;

                    window.color(at, at) == Some([0, 255, 0])
                });

                assert!(drawn, "{kind} in a {shown}");
            }

            if shown == "preview" {
                window.heard();
                window.input(MouseUpEvent {
                    position: at(60., 60.),
                    ..MouseUpEvent::default()
                });
                assert_eq!(window.heard()[0]["type"], "drop", "{kind}");
            }
        }
    }
}
