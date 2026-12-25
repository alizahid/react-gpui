//! A window that is on no screen, for tests: what a commit draws in it, pixel by pixel where the
//! system can say, and what JavaScript hears of what is done to it. A package that draws has this
//! for its own tests with the `harness` feature.

use std::{rc::Rc, time::Duration};

use gpui::{
    AnyWindowHandle, App, AppContext, HeadlessAppContext, InputEvent, Modifiers, MouseButton,
    MouseDownEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point, TestAppContext, point, px, size,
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
    cx: HeadlessAppContext,
    pub(crate) host: Rc<Host>,
    window: AnyWindowHandle,
}

/// The host of an app with these packages built into it, and an empty `<Window>` in its tree.
fn host(modules: &[Factory], cx: &mut App) -> Rc<Host> {
    let context = Context::new("check");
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
    /// to the first `<Window>` in it.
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
    let mut cx = TestAppContext::single();
    let host = cx.update(|cx| host(modules, cx));

    host.state.borrow_mut().commit(commit);

    let (_, cx) = cx.add_window_view(|window, cx| RootView::new(WINDOW, json!({}), window, cx));
    let window = cx.update(|window, _| window.window_handle());

    host.state.borrow_mut().windows.insert(WINDOW, window);
    host.state
        .borrow_mut()
        .wanted
        .borrow_mut()
        .push((focus, Ask::Focus));
    cx.simulate_accessibility_activation();

    for _ in 0..2 {
        cx.update(|window, cx| {
            window.refresh();
            window.draw(cx).clear(cx);
        });
        cx.run_until_parked();
    }

    let tree = cx.update(|window, _| window.debug_a11y_tree_json());

    serde_json::from_str(&tree.unwrap()).unwrap()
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

    // A view and a field, each in a view of its own, the second under the first.
    for (outer, inner, kind) in [(2, 3, "view"), (4, 5, "textbox")] {
        commands.extend([
            json!(["create", outer, "view"]),
            json!(["props", outer, { "style": [
                { "d": square("50px", "#ff0000") },
                { "s": "focusWithin", "d": { "background": "#0000ff" } },
            ] }]),
            json!(["create", inner, kind]),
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
    // JavaScript gives it to the field, which is built after the view that loses it.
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
fn a_disabled_menu_item_leaves_its_key_to_the_field_with_the_keyboard() {
    let mut window = Harness::new(100., 100.);

    window.activate();
    window.commit(json!([
        ["create", 2, "textbox"],
        ["props", 2, { "events": ["change"], "value": "ab" }],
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

    assert_eq!(heard.last().unwrap()["type"], "change", "{heard:?}");

    // The same for an item in a menu that is disabled.
    window.commit(json!([
        ["props", 2, { "events": ["change"], "value": "ab" }],
        ["props", 4, { "label": "Row", "disabled": true }],
        ["props", 5, { "label": "Delete", "shortcut": "backspace", "events": ["click"] }],
    ]));
    window.update(|_, cx| crate::host::emit(cx, "none", Json::Null));
    window.key("backspace");

    let heard = window.heard();

    assert_eq!(heard.last().unwrap()["type"], "change", "{heard:?}");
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
fn a_field_is_told_the_keyboard_has_gone_before_another_is_told_it_has_come() {
    let mut window = Harness::new(100., 100.);
    let events = json!(["focus", "blur"]);
    let types = |window: &mut Harness| -> Vec<String> {
        window
            .heard()
            .iter()
            .map(|event| {
                format!(
                    "{} {} {}",
                    event["id"],
                    event["type"].as_str().unwrap(),
                    event["value"]
                )
            })
            .collect()
    };

    window.activate();
    window.commit(json!([
        ["create", 2, "textbox"],
        ["props", 2, { "events": events, "value": "a" }],
        ["append", WINDOW, 2],
        ["create", 3, "textbox"],
        ["props", 3, { "events": events, "value": "b" }],
        ["append", WINDOW, 3],
        ["create", 4, "view"],
        ["props", 4, { "events": events, "focusable": true }],
        ["append", WINDOW, 4],
    ]));
    window.key("tab");
    window.key("tab");
    assert_eq!(
        types(&mut window),
        [r#"2 focus "a""#, r#"2 blur "a""#, r#"3 focus "b""#]
    );
    window.key("shift-tab");
    assert_eq!(types(&mut window), [r#"3 blur "b""#, r#"2 focus "a""#]);
    window.key("tab");
    window.key("tab");
    assert_eq!(types(&mut window)[2..], [r#"3 blur "b""#, "4 focus null"]);
}

#[test]
fn a_field_that_takes_the_keyboard_as_it_is_made_does_not_scroll() {
    let mut window = Harness::new(100., 100.);
    let row = |height: &str| {
        json!([{ "d": {
            "size": { "width": "50px", "height": height },
            "flex_shrink": 0.0,
        } }])
    };

    window.activate();
    window.commit(json!([
        ["create", 2, "view"],
        ["props", 2, { "events": ["scroll"], "style": [{ "d": {
            "size": { "width": "50px", "height": "50px" },
            "overflow": { "y": "Scroll" },
        } }] }],
        ["append", WINDOW, 2],
        ["create", 3, "view"],
        ["props", 3, { "style": row("200px") }],
        ["append", 2, 3],
    ]));
    // The last thing done was by a key, as when Return adds a row.
    window.key("a");
    window.commit(json!([
        ["create", 4, "textbox"],
        ["props", 4, { "events": ["focus"], "autoFocus": true, "style": row("20px") }],
        ["append", 2, 4],
    ]));
    window.wait(600);

    let heard = window.heard();

    assert_eq!(heard.len(), 1, "{heard:?}");
    assert_eq!(heard[0]["type"], "focus");
}

#[test]
fn a_view_shows_at_once_that_a_new_field_has_taken_the_keyboard() {
    let mut window = Harness::new(100., 100.);
    let row = |id: u32| {
        [
            json!(["create", id, "view"]),
            json!(["props", id, { "style": [
                { "d": { "size": { "width": "50px", "height": "50px" }, "background": "#ff0000" } },
                { "d": { "background": "#0000ff" }, "s": "focusWithin" },
            ] }]),
            json!(["append", WINDOW, id]),
            json!(["create", id + 1, "textbox"]),
            json!(["props", id + 1, { "autoFocus": true }]),
            json!(["append", id, id + 1]),
        ]
    };

    window.activate();
    window.commit(Json::Array(row(2).to_vec()));
    // Only the frames that are asked for from here, and not one the test asks for.
    window
        .host
        .state
        .borrow_mut()
        .commit(Json::Array(row(4).to_vec()));
    window.update(|window, _| window.refresh());
    window.cx.run_until_parked();

    let colors = [window.color(45., 45.), window.color(45., 95.)];

    if colors[0].is_some() {
        assert_eq!(colors, [Some([255, 0, 0]), Some([0, 0, 255])]);
    }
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
