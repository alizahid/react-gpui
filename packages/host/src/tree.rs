//! The retained copy of React's host tree, and the effects a commit asks for.

use std::{
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
};

use gpui::{AnyWindowHandle, Entity, FocusHandle, Resource};
use serde_json::{Map, Value as Json};

use crate::{
    scroll::{Laid, Scroll},
    textbox::TextBox,
};

pub const ROOT: u32 = 0;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Pseudo {
    Hover,
    Active,
    Focus,
    FocusVisible,
    FocusWithin,
    Disabled,
}

/// Declarations and the condition they apply under, as `style.ts` normalises them.
pub struct Rule {
    pub pseudo: Option<Pseudo>,
    pub min_width: f32,
    pub declarations: Vec<(String, Json)>,
}

#[derive(Default)]
pub struct Node {
    pub kind: String,
    pub parent: Option<u32>,
    pub children: Vec<u32>,
    pub text: String,
    pub hidden: bool,
    pub rules: Vec<Rule>,
    pub events: HashSet<String>,
    /// Every other prop, as sent.
    pub props: Map<String, Json>,
}

impl Node {
    pub fn flag(&self, name: &str) -> bool {
        self.props
            .get(name)
            .and_then(Json::as_bool)
            .unwrap_or(false)
    }

    fn set_props(&mut self, mut props: Map<String, Json>) {
        self.events = strings(props.remove("events"));
        self.rules = rules(props.remove("style"));
        self.props = props;
    }
}

/// Work the host does after JavaScript returns. Host functions cannot reach GPUI's context,
/// so they queue what they need and [`crate::host::Host`] carries it out.
pub enum Effect {
    OpenWindow(u32),
    CloseWindow(AnyWindowHandle),
    SetTitle(AnyWindowHandle, String),
    Timer {
        id: u32,
        ms: f64,
    },
    QuitMode(String),
    /// `dark` or `light` to force the app's appearance, anything else to follow the system.
    Theme(String),
    Fetch(Json),
    Quit,
    Hide,
    OpenUrl(String),
    ClipboardWrite(String),
    /// The id is JavaScript's, so it can match the answer to the promise.
    ClipboardRead(u32),
    /// `close`, `minimize`, `zoom` or `toggleFullscreen`.
    Window(AnyWindowHandle, String),
    HideOthers,
    ShowAll,
    /// A menu changed, so the menu bar is rebuilt.
    Menus,
    /// `native(module).callAsync(method, payload)`. The id is JavaScript's, for the answer.
    Native {
        id: u32,
        module: String,
        method: String,
        payload: Json,
    },
}

pub struct State {
    pub nodes: HashMap<u32, Node>,
    pub windows: HashMap<u32, AnyWindowHandle>,
    /// Windows left open by the app a reload replaced, oldest first, for the new app to take over.
    pub spare: VecDeque<AnyWindowHandle>,
    pub effects: Vec<Effect>,
    /// Set when the tree changed and the windows need another frame.
    pub dirty: bool,
    /// The folder the bundle is in. Relative paths, such as an image's, start here.
    pub root: PathBuf,
    /// The editing state of each `<TextBox>`, made the first time it is painted. It is behind a
    /// `RefCell` because that happens while the tree is borrowed for a frame.
    pub inputs: RefCell<HashMap<u32, Entity<TextBox>>>,
    /// The focus handle of each `<View>` that can take the keyboard, and whether it had it at the
    /// last frame, which is how JavaScript is told when that changes. Made, like the inputs,
    /// while the tree is borrowed.
    pub focuses: RefCell<HashMap<u32, (FocusHandle, bool)>>,
    /// What JavaScript has asked of a node with `ref.focus()`, `ref.blur()` or
    /// `ref.scrollIntoView()`. It is done when the node is next painted.
    /// ponytail: one at a time, the last one asked. A queue if two in one frame ever matter.
    pub wanted: Cell<Option<(u32, Ask)>>,
    /// The scroll state of each `<View>` that scrolls, or that JavaScript has scrolled.
    pub scrolls: RefCell<HashMap<u32, Scroll>>,
    /// The size JavaScript was last told each `<View>` with an `onLayout` has.
    pub laid: RefCell<HashMap<u32, Laid>>,
    /// What each `<Image>` with an `onLoad` or `onError` showed when JavaScript was last told
    /// how loading it went, so that it is told once for each thing the image shows.
    pub loaded: RefCell<HashMap<u32, Resource>>,
    /// The system's appearance, `dark` or `light`, for a window that has not reported its own yet.
    pub theme: &'static str,
    /// Whether the app has chosen a theme of its own with `setTheme`.
    pub forced: bool,
}

/// What a ref can ask of its node: to take the keyboard, to give it up, or to come into view.
#[derive(Clone, Copy, PartialEq)]
pub enum Ask {
    Focus,
    Blur,
    Show,
}

impl Default for State {
    fn default() -> Self {
        Self {
            nodes: HashMap::from([(ROOT, Node::default())]),
            windows: HashMap::new(),
            spare: VecDeque::new(),
            effects: Vec::new(),
            dirty: false,
            root: PathBuf::new(),
            inputs: RefCell::default(),
            focuses: RefCell::default(),
            wanted: Cell::new(None),
            scrolls: RefCell::default(),
            laid: RefCell::default(),
            loaded: RefCell::default(),
            theme: "light",
            forced: false,
        }
    }
}

/// What a `src` names: something to fetch, or a file. A relative path is one beside the bundle,
/// which is what importing a file gives and where the build puts `assets`. Joining an absolute
/// path gives that path back.
fn source(root: &Path, src: &str) -> Resource {
    if src.starts_with("http://") || src.starts_with("https://") {
        Resource::Uri(src.to_owned().into())
    } else {
        Resource::Path(root.join(src).into())
    }
}

impl State {
    /// What an `<Image>` shows.
    pub fn image(&self, node: &Node) -> Resource {
        let src = node
            .props
            .get("src")
            .and_then(Json::as_str)
            .unwrap_or_default();

        source(&self.root, src)
    }

    /// Applies one commit from the reconciler: a list of `[op, id, ...args]`.
    pub fn commit(&mut self, commands: Json) {
        let mut menus = false;

        for command in commands.as_array().into_iter().flatten() {
            let id = |index: usize| command[index].as_u64().unwrap_or(0) as u32;

            // Checked before the command is applied, while a node being removed still exists.
            menus |= [id(1), id(2)].iter().any(|id| {
                self.nodes
                    .get(id)
                    .is_some_and(|node| node.kind.contains("menu"))
            });

            match command[0].as_str().unwrap_or_default() {
                "create" => {
                    let kind = command[2].as_str().unwrap_or_default().to_owned();
                    self.nodes.insert(
                        id(1),
                        Node {
                            kind,
                            ..Default::default()
                        },
                    );
                }
                "props" => self.set_props(id(1), command[2].clone()),
                "text" => self.update(id(1), |node| {
                    node.text = command[2].as_str().unwrap_or_default().to_owned()
                }),
                "hidden" => self.update(id(1), |node| {
                    node.hidden = command[2].as_bool().unwrap_or(false)
                }),
                "append" => self.insert(id(1), id(2), None),
                "insert" => self.insert(id(1), id(2), Some(id(3))),
                "remove" => self.remove(id(2)),
                _ => {}
            }
        }

        if menus {
            self.effects.push(Effect::Menus);
        }

        self.dirty = true;
    }

    fn update(&mut self, id: u32, change: impl FnOnce(&mut Node)) {
        if let Some(node) = self.nodes.get_mut(&id) {
            change(node);
        }
    }

    fn set_props(&mut self, id: u32, props: Json) {
        let Json::Object(props) = props else { return };

        self.update(id, |node| node.set_props(props));

        if let (Some(window), Some(node)) = (self.windows.get(&id), self.nodes.get(&id)) {
            let title = node
                .props
                .get("title")
                .and_then(Json::as_str)
                .unwrap_or_default();
            self.effects
                .push(Effect::SetTitle(*window, title.to_owned()));
        }
    }

    /// Appends, or inserts before a sibling. React moves a child by inserting it again.
    fn insert(&mut self, parent: u32, child: u32, before: Option<u32>) {
        let attached = self
            .nodes
            .get(&child)
            .is_some_and(|node| node.parent.is_some());

        self.detach(child);
        self.update(child, |node| node.parent = Some(parent));
        self.update(parent, |node| {
            let index = before.and_then(|before| node.children.iter().position(|&id| id == before));
            node.children
                .insert(index.unwrap_or(node.children.len()), child);
        });

        if parent == ROOT
            && !attached
            && self
                .nodes
                .get(&child)
                .is_some_and(|node| node.kind == "window")
        {
            self.effects.push(Effect::OpenWindow(child));
        }
    }

    fn detach(&mut self, child: u32) {
        if let Some(parent) = self
            .nodes
            .get_mut(&child)
            .and_then(|node| node.parent.take())
        {
            self.update(parent, |node| node.children.retain(|&id| id != child));
        }
    }

    /// React removes only the top of a deleted subtree, so the rest is freed here.
    fn remove(&mut self, id: u32) {
        self.detach(id);

        if let Some(window) = self.windows.remove(&id) {
            self.effects.push(Effect::CloseWindow(window));
        }

        let mut pending = vec![id];

        while let Some(id) = pending.pop() {
            self.inputs.get_mut().remove(&id);
            self.focuses.get_mut().remove(&id);
            self.scrolls.get_mut().remove(&id);
            self.laid.get_mut().remove(&id);
            self.loaded.get_mut().remove(&id);

            if self.wanted.get().is_some_and(|(wanted, _)| wanted == id) {
                self.wanted.set(None);
            }
            pending.extend(
                self.nodes
                    .remove(&id)
                    .map(|node| node.children)
                    .unwrap_or_default(),
            );
        }
    }
}

fn strings(value: Option<Json>) -> HashSet<String> {
    let Some(Json::Array(items)) = value else {
        return HashSet::new();
    };

    items
        .into_iter()
        .filter_map(|item| item.as_str().map(str::to_owned))
        .collect()
}

fn rules(value: Option<Json>) -> Vec<Rule> {
    let Some(Json::Array(items)) = value else {
        return Vec::new();
    };

    items
        .into_iter()
        .map(|mut item| Rule {
            pseudo: match item["s"].as_str() {
                Some("hover") => Some(Pseudo::Hover),
                Some("active") => Some(Pseudo::Active),
                Some("focus") => Some(Pseudo::Focus),
                Some("focusVisible") => Some(Pseudo::FocusVisible),
                Some("focusWithin") => Some(Pseudo::FocusWithin),
                Some("disabled") => Some(Pseudo::Disabled),
                _ => None,
            },
            min_width: item["w"].as_f64().unwrap_or(0.) as f32,
            declarations: match item["d"].take() {
                Json::Object(declarations) => {
                    let mut declarations: Vec<_> = declarations.into_iter().collect();
                    // Longhands beat shorthands whatever order they were written in, as in StyleX.
                    declarations.sort_by_key(|(property, _)| crate::style::specificity(property));
                    declarations
                }
                _ => Vec::new(),
            },
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_a_src_names() {
        let root = Path::new("/app/dist");
        let file = |path: &str| Resource::Path(Path::new(path).into());

        // What `import logo from "./logo.svg"` gives, and a file in the bundled `assets`.
        assert_eq!(
            source(root, "./logo-1a2b.svg"),
            file("/app/dist/./logo-1a2b.svg")
        );
        assert_eq!(
            source(root, "assets/logo.svg"),
            file("/app/dist/assets/logo.svg")
        );
        assert_eq!(source(root, "/tmp/photo.png"), file("/tmp/photo.png"));
        assert_eq!(
            source(root, "https://example.com/a.png"),
            Resource::Uri("https://example.com/a.png".into())
        );
    }
}
