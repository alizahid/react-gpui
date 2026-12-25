//! The menu bar: the app menu, the Edit menu, the menus of the `<MenuBar>` in the tree, then the
//! Window menu.

use gpui::{
    Action, AnyWindowHandle, App, KeyBinding, KeyBindingMetaIndex, Menu, MenuItem, OsAction,
    Window, actions,
};
use serde_json::{Value as Json, json};

use crate::{
    host::{self, HostHandle, emit},
    tree::{Node, ROOT, State},
};

actions!(
    react_gpui,
    [Hide, HideOthers, ShowAll, Quit, Minimize, Zoom, CloseWindow]
);

// What the Edit menu and its shortcuts ask of the field that has the keyboard.
actions!(react_gpui, [Undo, Redo, Cut, Copy, Paste, SelectAll]);

/// Marks a key the menus have bound, which they bind again each time.
const OURS: KeyBindingMetaIndex = KeyBindingMetaIndex(u32::MAX);

/// A click on a menu item, or its shortcut. `id` is the item's node.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = react_gpui, no_json)]
struct Click {
    id: u32,
}

/// What a disabled item has in its place. Nothing listens for it, so macOS greys the item out and
/// its key goes on to what has the keyboard, as Backspace is to while Delete is disabled.
#[derive(Clone, PartialEq, Action)]
#[action(namespace = react_gpui, no_json)]
struct Disabled {
    id: u32,
}

/// Registers what the menus do and puts up the default ones. Needs the [`HostHandle`] global.
pub fn init(cx: &mut App) {
    fn on_active_window(cx: &mut App, action: fn(&mut Window)) {
        if let Some(window) = front_window(cx) {
            host::with_window(cx, window, action);
        }
    }

    cx.on_action(|_: &Hide, cx| cx.hide());
    cx.on_action(|_: &HideOthers, cx| cx.hide_other_apps());
    cx.on_action(|_: &ShowAll, cx| cx.unhide_other_apps());
    cx.on_action(|_: &Quit, cx| cx.quit());
    cx.on_action(|_: &Minimize, cx| on_active_window(cx, |window| window.minimize_window()));
    cx.on_action(|_: &Zoom, cx| on_active_window(cx, |window| window.zoom_window()));
    cx.on_action(|_: &CloseWindow, cx| on_active_window(cx, |window| window.remove_window()));

    cx.on_action(|click: &Click, cx| {
        // The handler's `app.window` is the window in front, which may be none: 0 is no node's id.
        let active = front_window(cx);
        let host = cx.global::<HostHandle>().0.clone();
        let window = host
            .state
            .borrow()
            .windows
            .iter()
            .find(|(_, handle)| Some(**handle) == active)
            .map_or(0, |(&id, _)| id);

        emit(
            cx,
            "event",
            json!({ "id": click.id, "type": "click", "window": window }),
        );
    });

    update(cx);
}

/// The window a menu item acts on. The app has no main window while it is in the background,
/// where a shortcut can still reach it, so the frontmost of its windows stands in.
fn front_window(cx: &App) -> Option<AnyWindowHandle> {
    cx.active_window()
        .or_else(|| cx.window_stack()?.first().copied())
}

/// Replaces the menu bar and its shortcuts. Runs at startup and after any commit that touches a menu.
pub fn update(cx: &mut App) {
    let host = cx.global::<HostHandle>().0.clone();
    let mut bindings = Vec::new();

    let menus = {
        let state = host.state.borrow();
        let children = state
            .nodes
            .get(&ROOT)
            .map(|root| root.children.as_slice())
            .unwrap_or_default();
        let bar = children
            .iter()
            .filter_map(|id| state.nodes.get(id))
            .find(|node| node.kind == "menubar");
        let own = bar.map(|bar| bar.children.as_slice()).unwrap_or_default();

        // The app, Edit and Window menus are the host's, so an app only describes what is
        // particular to it.
        // ponytail: they cannot be changed or left out; add a prop on <MenuBar> when an app needs to.
        let mut keys = Vec::new();
        let mut menus = vec![app_menu(&mut keys)];
        let window = window_menu(&mut keys);

        menus.extend(
            own.iter()
                .filter_map(|id| state.nodes.get(id))
                .map(|node| menu(&state, node, false, cx, &mut bindings)),
        );
        // A key the app has an item for is that item's alone: ⌘W is Close Tab in an app with tabs,
        // and is not to close the window while that is disabled.
        keys.retain(|key| {
            !bindings
                .iter()
                .any(|own| own.keystrokes() == key.keystrokes())
        });
        bindings.extend(keys);

        // Edit goes where apps have it: after File if that is the app's first menu, and
        // otherwise first.
        let file = menus.get(1).is_some_and(|menu| menu.name == "File");

        menus.insert(1 + usize::from(file), edit_menu(&mut bindings));
        menus.push(window);
        menus
    };

    // Any other is a package's, which bound it as it started. The menus are set after them all so
    // the items show their shortcuts. macOS shows the first of an action's, so what a package has
    // bound to one in the Edit menu goes after the menu's own.
    let (edits, theirs): (Vec<_>, Vec<_>) = cx
        .key_bindings()
        .borrow()
        .bindings()
        .filter(|binding| binding.meta() != Some(OURS))
        .cloned()
        .partition(|binding| binding.action().name().starts_with("react_gpui::"));

    cx.clear_key_bindings();
    cx.bind_keys(theirs);
    cx.bind_keys(bindings.into_iter().map(|binding| binding.with_meta(OURS)));
    cx.bind_keys(edits);
    cx.set_menus(menus);
}

/// A menu in the bar or inside another, and what is in it. All of that is disabled with it.
fn menu(
    state: &State,
    node: &Node,
    disabled: bool,
    cx: &App,
    bindings: &mut Vec<KeyBinding>,
) -> Menu {
    let disabled = disabled || node.flag("disabled");
    let label = |node: &Node| {
        node.props
            .get("label")
            .and_then(Json::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let mut items = Vec::new();

    for (&id, child) in node
        .children
        .iter()
        .filter_map(|id| Some((id, state.nodes.get(id)?)))
    {
        items.push(match child.kind.as_str() {
            "submenu" => MenuItem::submenu(menu(state, child, disabled, cx, bindings)),
            "menuseparator" => MenuItem::separator(),
            // A menu item: `<MenuBar>` renders nothing else.
            _ => {
                let disabled = disabled || child.flag("disabled");
                let action: Box<dyn Action> = if disabled {
                    Box::new(Disabled { id })
                } else {
                    Box::new(Click { id })
                };

                // Bound even when disabled, so the item still shows its shortcut.
                if let Some(keys) = child.props.get("shortcut").and_then(Json::as_str) {
                    match KeyBinding::load(keys, action.boxed_clone(), None, false, None, cx) {
                        Ok(binding) => bindings.push(binding),
                        Err(error) => eprintln!("[menu] {error}"),
                    }
                }

                MenuItem::Action {
                    name: label(child).into(),
                    action,
                    os_action: None,
                    checked: child.flag("checked"),
                    disabled,
                }
            }
        });
    }

    Menu::new(label(node)).items(items).disabled(disabled)
}

/// The first menu, which macOS titles with the app's name whatever it is called here. Without a
/// menu bar of its own, a macOS app leaves the previous app's menus on screen and has no ⌘Q.
fn app_menu(bindings: &mut Vec<KeyBinding>) -> Menu {
    bindings.extend([
        KeyBinding::new("cmd-h", Hide, None),
        KeyBinding::new("alt-cmd-h", HideOthers, None),
        KeyBinding::new("cmd-q", Quit, None),
    ]);

    Menu::new("App").items([
        MenuItem::action("Hide", Hide),
        MenuItem::action("Hide Others", HideOthers),
        MenuItem::action("Show All", ShowAll),
        MenuItem::separator(),
        MenuItem::action("Quit", Quit),
    ])
}

/// What a text field does with its text. The items reach whichever field has the keyboard, and
/// are greyed out while none does.
fn edit_menu(bindings: &mut Vec<KeyBinding>) -> Menu {
    // Command on macOS, Control elsewhere.
    let [undo, redo, cut, copy, paste, all] = if cfg!(target_os = "macos") {
        ["cmd-z", "cmd-shift-z", "cmd-x", "cmd-c", "cmd-v", "cmd-a"]
    } else {
        [
            "ctrl-z",
            "ctrl-shift-z",
            "ctrl-x",
            "ctrl-c",
            "ctrl-v",
            "ctrl-a",
        ]
    };

    bindings.extend([
        KeyBinding::new(undo, Undo, None),
        KeyBinding::new(redo, Redo, None),
        KeyBinding::new(cut, Cut, None),
        KeyBinding::new(copy, Copy, None),
        KeyBinding::new(paste, Paste, None),
        KeyBinding::new(all, SelectAll, None),
    ]);

    // Redo is also Control-Y where that is what people expect.
    if !cfg!(target_os = "macos") {
        bindings.push(KeyBinding::new("ctrl-y", Redo, None));
    }

    Menu::new("Edit").items([
        MenuItem::os_action("Undo", Undo, OsAction::Undo),
        MenuItem::os_action("Redo", Redo, OsAction::Redo),
        MenuItem::separator(),
        MenuItem::os_action("Cut", Cut, OsAction::Cut),
        MenuItem::os_action("Copy", Copy, OsAction::Copy),
        MenuItem::os_action("Paste", Paste, OsAction::Paste),
        MenuItem::os_action("Select All", SelectAll, OsAction::SelectAll),
    ])
}

/// The last menu. macOS adds its own items to a menu with this name: tiling, full screen and the
/// list of open windows.
fn window_menu(bindings: &mut Vec<KeyBinding>) -> Menu {
    bindings.extend([
        KeyBinding::new("cmd-m", Minimize, None),
        KeyBinding::new("cmd-w", CloseWindow, None),
    ]);

    Menu::new("Window").items([
        MenuItem::action("Minimize", Minimize),
        MenuItem::action("Zoom", Zoom),
        MenuItem::separator(),
        MenuItem::action("Close Window", CloseWindow),
    ])
}
