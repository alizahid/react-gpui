//! The retained copy of React's host tree, and the effects a commit asks for.

use std::{
    any::{Any, TypeId},
    cell::{Cell, OnceCell, RefCell},
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
};

use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::{AnyWindowHandle, FocusHandle, Image, ImageFormat, Resource, StyleRefinement};
use serde_json::{Map, Value as Json};

use crate::{
    Grip, Root,
    element::Draw,
    images::{Drawing, Key},
    rows::Rows,
    scroll::{Laid, Scroll},
    style::Motion,
};

pub const ROOT: u32 = 0;

/// A state a style is for. Their order here is the order their styles go on in, where GPUI
/// leaves that to us: a later one overrides an earlier one. So `DragOver`, which is for every
/// drag, comes before the two that tell drags apart.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Pseudo {
    Hover,
    Active,
    // Under the two after it, as GPUI has its own.
    FocusWithin,
    Focus,
    FocusVisible,
    Disabled,
    ContextMenu,
    GroupHover,
    GroupActive,
    GroupDragOver,
    DragOver,
    DragAccept,
    DragReject,
}

/// Declarations and the condition they apply under, as `style.ts` normalises them.
pub struct Rule {
    pub pseudo: Option<Pseudo>,
    /// The name of the group a `GroupHover` or `GroupActive` is about, if it has one.
    pub group: Option<String>,
    /// What the node has to be in itself, as `checked`: each is a prop of it that is `true`, or
    /// what a package says of it.
    pub held: Vec<String>,
    pub min_width: f32,
    /// Shared, because it is a large thing to copy for every frame the node is in.
    pub style: Rc<StyleRefinement>,
}

#[derive(Default)]
pub struct Node {
    pub kind: String,
    /// What draws it, for one that is a package's.
    pub draw: Option<Draw>,
    pub parent: Option<u32>,
    pub children: Vec<u32>,
    pub text: String,
    pub hidden: bool,
    pub rules: Vec<Rule>,
    /// What it listens for: a few names at the most, which are quicker looked through than hashed.
    pub events: Vec<String>,
    /// The runs of its `animation`, one after another.
    pub animation: Rc<[Motion]>,
    pub spring: Option<Rc<Motion>>,
    /// Every other prop, as sent.
    pub props: Map<String, Json>,
    /// The image its `src` holds, if that is a `data:` URI: read once for each `src`.
    pub(crate) embedded: OnceCell<Option<Arc<Image>>>,
    /// Whether JavaScript has been told how loading its `src` went, which it is once for each.
    pub(crate) loaded: Cell<bool>,
    /// The document an `<Svg>` makes, until a commit touches it or what is inside it.
    pub(crate) document: OnceCell<Rc<str>>,
    /// What an `<Svg>` was last drawn as.
    pub(crate) drawing: Rc<RefCell<Option<Drawing>>>,
    /// What a package says it is in, besides what its props do: see `Node::set_state`.
    pub(crate) states: RefCell<Vec<&'static str>>,
}

impl Node {
    /// Whether it listens for this event.
    pub fn hears(&self, event: &str) -> bool {
        self.events.iter().any(|name| name == event)
    }

    pub fn flag(&self, name: &str) -> bool {
        self.props
            .get(name)
            .and_then(Json::as_bool)
            .unwrap_or(false)
    }

    /// The rules that apply in a window this wide with the node as it is. Whether one for a
    /// `pseudo` does is GPUI's to say, as it paints.
    pub fn rules(&self, width: f32) -> impl Iterator<Item = &Rule> {
        let is = |state: &String| {
            self.flag(state) || self.states.borrow().iter().any(|held| held == state)
        };

        self.rules
            .iter()
            .filter(move |rule| rule.min_width <= width && rule.held.iter().all(is))
    }

    /// An `<Image>`'s `maxPixelSize`. An SVG has none: it is drawn from shapes, and GPUI draws it
    /// at a scale of its own that a smaller copy would lose.
    /// ponytail: an SVG is told by its name. One under another name is shrunk like any image.
    pub fn max_pixels(&self) -> Option<u32> {
        let src = self.props.get("src").and_then(Json::as_str)?;
        let most = self.props.get("maxPixelSize").and_then(Json::as_f64)?;

        (most >= 1. && !src.ends_with(".svg")).then_some(most.round() as u32)
    }

    /// The image an `<Image>` holds in its `src` itself, as what `clipboard.readImage` gives is.
    pub fn embedded(&self) -> Option<Arc<Image>> {
        self.embedded
            .get_or_init(|| {
                let src = self.props.get("src").and_then(Json::as_str)?;

                embedded(src).map(Arc::new)
            })
            .clone()
    }

    fn set_props(&mut self, mut props: Map<String, Json>) {
        self.events = strings(props.remove("events"));
        self.rules = rules(props.remove("style"));
        self.animation = match props.remove("animation") {
            Some(Json::Array(steps)) => steps.into_iter().map(Motion::from).collect(),
            Some(step @ Json::Object(_)) => Rc::new([step.into()]),
            _ => Rc::default(),
        };
        self.spring = props
            .remove("spring")
            .filter(Json::is_object)
            .map(|spring| Rc::new(spring.into()));

        if self.props.get("src") != props.get("src") {
            self.embedded = OnceCell::new();
            self.loaded = Cell::new(false);
        }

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
    /// To tell JavaScript when the next frame is about to be drawn.
    Frame,
    /// A list was moved from JavaScript, which is to make the rows that show now.
    Rows(u32),
    QuitMode(String),
    /// `dark` or `light` to force the app's appearance, anything else to follow the system.
    Theme(String),
    Quit,
    Hide,
    OpenUrl(String),
    ClipboardWrite(String),
    /// A `data:` URI, or the path of a file.
    ClipboardWriteImage(String),
    /// The id is JavaScript's, so it can match the answer to the promise. Then what is asked
    /// for: `text`, `image` or `files`.
    ClipboardRead(u32, String),
    /// `close`, `minimize`, `zoom` or `toggleFullscreen`.
    Window(AnyWindowHandle, String),
    /// `Files.pick(options)`, with the id JavaScript has for the answer among them.
    OpenDialog(Json),
    /// `Files.getPath(options)`, likewise.
    SaveDialog(Json),
    /// `Alert.alert(options)`, likewise.
    Alert(Json),
    ShowNotification(Json),
    DismissNotification(String),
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

/// What a package keeps for one node, by its type.
type Kept = HashMap<TypeId, Box<dyn Any>>;

pub struct State {
    /// Which load of the app this is the tree of. No two in a process have the same.
    pub load: u32,
    /// What packages draw, by the kinds of node they draw it for: `ui.button`.
    pub draws: HashMap<String, Draw>,
    /// What packages do to the root of every window, and put in every view that drags one.
    pub roots: Vec<Root>,
    pub grips: Vec<Grip>,
    /// What packages keep for their nodes from frame to frame. It is behind a `RefCell` because
    /// that is made while the tree is borrowed for a frame.
    pub kept: RefCell<HashMap<u32, Kept>>,
    pub nodes: HashMap<u32, Node>,
    pub windows: HashMap<u32, AnyWindowHandle>,
    /// Windows left open by the app a reload replaced, oldest first, for the new app to take over.
    pub spare: VecDeque<AnyWindowHandle>,
    /// How many windows are on their way to being open.
    pub opening: usize,
    /// Windows to close once those are: an app that quits with its last window would quit in
    /// between, where one `<Window>` takes another's place.
    pub closing: Vec<AnyWindowHandle>,
    /// What a ref asked of a window that was not open yet, to do once it is.
    pub early: Vec<Json>,
    pub effects: Vec<Effect>,
    /// The `<Window>`s the tree has changed in, each of which needs another frame.
    pub dirty: HashSet<u32>,
    /// The folder the bundle is in. Relative paths, such as an image's, start here.
    pub root: PathBuf,
    /// The focus handle of each node that can take the keyboard, and whether it had it at the
    /// last frame, which is how JavaScript is told when that changes. Made while the tree is
    /// borrowed too.
    pub focuses: RefCell<HashMap<u32, (FocusHandle, bool)>>,
    /// What JavaScript has asked of a node with `ref.focus()`, `ref.blur()` or
    /// `ref.scrollIntoView()`. It is done when the node is next painted.
    pub wanted: RefCell<Vec<(u32, Ask)>>,
    /// The `<View>` that wears its `:context-menu` styles, and the menu it opened. The view is
    /// the last one whose `onContextMenu` was called. Its menu is the first `<Anchored>` made or
    /// changed after that: the view is this for as long as that one is there, or until the next
    /// press if there is none by then.
    /// ponytail: an `<Anchored>` that is not its menu and changes just then is taken for it.
    /// Have JavaScript say which is the menu if that ever shows.
    pub menu: Cell<Option<(u32, Option<u32>)>>,
    /// The `dragType` of the `<View drag>` last dragged, which while a drag is on is what is in
    /// the air.
    pub dragged: RefCell<Option<String>>,
    /// Set while a view is built again as what is dragged: the view, and how big it was when
    /// last laid out. What is built then looks as it does at rest and does nothing.
    pub copying: Cell<Option<(u32, Option<gpui::Size<gpui::Pixels>>)>>,
    /// The scroll state of each view and list that scrolls, or that JavaScript has scrolled: see
    /// [`State::scroll`].
    pub scrolls: RefCell<HashMap<u32, Scroll>>,
    /// The size JavaScript was last told each `<View>` with an `onLayout` has.
    pub laid: RefCell<HashMap<u32, Laid>>,
    /// What a package paints over the window, and how far: see `Node::raise`.
    pub raised: RefCell<HashMap<u32, usize>>,
    /// The system's appearance, `dark` or `light`, for a window that has not reported its own yet.
    pub theme: &'static str,
    /// Whether the app has chosen a theme of its own with `setTheme`.
    pub forced: bool,
    /// Set when nothing in the app's host fetches an image by its URL, until the app has been
    /// told so, which it is once.
    pub offline: Cell<bool>,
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
        static LOADS: AtomicU32 = AtomicU32::new(0);

        Self {
            load: LOADS.fetch_add(1, Ordering::Relaxed),
            draws: HashMap::new(),
            roots: Vec::new(),
            grips: Vec::new(),
            kept: RefCell::default(),
            nodes: HashMap::from([(ROOT, Node::default())]),
            windows: HashMap::new(),
            spare: VecDeque::new(),
            opening: 0,
            closing: Vec::new(),
            early: Vec::new(),
            effects: Vec::new(),
            dirty: HashSet::new(),
            root: PathBuf::new(),
            focuses: RefCell::default(),
            wanted: RefCell::default(),
            menu: Cell::new(None),
            dragged: RefCell::new(None),
            copying: Cell::new(None),
            scrolls: RefCell::default(),
            laid: RefCell::default(),
            raised: RefCell::default(),
            theme: "light",
            forced: false,
            offline: Cell::new(false),
        }
    }
}

/// The attributes SVG spells with a hyphen, which React spells with a capital: `strokeWidth`.
/// The rest of SVG's are spelt the same in both: `viewBox`, `gradientUnits`.
const HYPHENATED: &[&str] = &[
    "alignment-baseline",
    "baseline-shift",
    "clip-path",
    "clip-rule",
    "color-interpolation",
    "color-interpolation-filters",
    "dominant-baseline",
    "fill-opacity",
    "fill-rule",
    "flood-color",
    "flood-opacity",
    "font-family",
    "font-size",
    "font-size-adjust",
    "font-stretch",
    "font-style",
    "font-variant",
    "font-weight",
    "image-rendering",
    "letter-spacing",
    "lighting-color",
    "marker-end",
    "marker-mid",
    "marker-start",
    "paint-order",
    "pointer-events",
    "shape-rendering",
    "stop-color",
    "stop-opacity",
    "stroke-dasharray",
    "stroke-dashoffset",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-opacity",
    "stroke-width",
    "text-anchor",
    "text-decoration",
    "text-rendering",
    "transform-origin",
    "vector-effect",
    "word-spacing",
    "writing-mode",
];

/// What SVG calls the attribute a prop is, or `None` for a prop that is not one.
fn attribute(name: &str, root: bool) -> Option<String> {
    match name {
        // What the `<Svg>`'s tooltip is like.
        _ if root && name.starts_with("tooltip") => return None,
        "className" => return Some("class".to_owned()),
        // An old spelling, which needs a namespace the document would have to declare.
        "xlinkHref" => return Some("href".to_owned()),
        _ if name.starts_with("xmlns") && name != "xmlns" => return None,
        _ => {}
    }

    let mut hyphenated = String::new();

    for letter in name.chars() {
        if letter.is_ascii_uppercase() {
            hyphenated.push('-');
        }

        hyphenated.push(letter.to_ascii_lowercase());
    }

    Some(if HYPHENATED.contains(&hyphenated.as_str()) {
        hyphenated
    } else {
        name.to_owned()
    })
}

/// Text as XML has it, in an attribute or between tags.
fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// The image a `data:` URI holds, in one of the formats GPUI reads.
pub fn embedded(src: &str) -> Option<Image> {
    let (kind, data) = src.strip_prefix("data:")?.split_once(";base64,")?;

    Some(Image::from_bytes(
        ImageFormat::from_mime_type(kind)?,
        STANDARD.decode(data).ok()?,
    ))
}

/// An image as a `data:` URI, which is how JavaScript holds one: it is a string, and an
/// `<Image>` shows it.
pub fn uri(image: &Image) -> String {
    format!(
        "data:{};base64,{}",
        image.format.mime_type(),
        STANDARD.encode(&image.bytes)
    )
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
    /// The scroll state of a node, made the first time it is asked for.
    pub fn scroll(&self, id: u32) -> Scroll {
        self.scrolls
            .borrow_mut()
            .entry(id)
            .or_insert_with(|| Scroll::of(self.nodes.get(&id)))
            .clone()
    }

    /// Brings the row a node is in into view, in each list around it. GPUI draws no other, and
    /// what is not drawn cannot take the keyboard or say where it is.
    pub fn uncover(&mut self, id: u32) {
        let mut next = Some(id);

        while let Some(node) = next.and_then(|id| self.nodes.get(&id)) {
            next = node.parent;

            if node.kind == "row"
                && let Some(list) = node.parent
                && let Some(index) = node.props.get("index").and_then(Json::as_u64)
            {
                self.move_rows(list, |rows| rows.show(index as usize, "nearest"));
            }
        }
    }

    /// Moves a list, and has JavaScript told of the rows that will show.
    pub fn move_rows(&mut self, id: u32, to: impl FnOnce(&Rows)) {
        if let Some(node) = self.nodes.get(&id)
            && let Some(rows) = self.scroll(id).rows
        {
            // What moves it may be about rows that came in the commit just before.
            rows.count(node);
            to(&rows);
            self.effects.push(Effect::Rows(id));
            self.touch(id);
        }
    }

    /// What an `<Image>` shows.
    pub fn image(&self, node: &Node) -> Resource {
        self.resource(
            node.props
                .get("src")
                .and_then(Json::as_str)
                .unwrap_or_default(),
        )
    }

    /// What a `src` names, for something that is about to show it.
    pub fn resource(&self, src: &str) -> Resource {
        let source = source(&self.root, src);

        if matches!(source, Resource::Uri(_)) && self.offline.replace(false) {
            eprintln!(
                "react-gpui: an image has a URL for its src ({src}), and this app has nothing \
                 to fetch it with. Add @react-gpui/networking to the app's dependencies."
            );
        }

        source
    }

    /// Every image an `<Image>` in the tree holds in its `src` itself.
    pub fn embeds(&self) -> HashSet<Arc<Image>> {
        self.nodes
            .values()
            .filter(|node| node.kind == "image")
            .filter_map(Node::embedded)
            .collect()
    }

    /// Every file and URL an `<Image>` in the tree has, on screen or not.
    pub fn images(&self) -> HashSet<Key> {
        self.nodes
            .values()
            .filter(|node| node.kind == "image")
            .filter_map(|node| {
                let src = node.props.get("src").and_then(Json::as_str)?;

                Some((source(&self.root, src), node.max_pixels()))
            })
            .collect()
    }

    /// The SVG document an `<svg>` node and what is inside it make: each node an element named
    /// for its kind, its props the attributes, its text the text.
    pub fn svg(&self, id: u32) -> Rc<str> {
        let write = || {
            let mut document = String::new();

            self.write_svg(id, true, &mut document);
            document.into()
        };

        self.nodes
            .get(&id)
            .map_or_else(write, |node| node.document.get_or_init(write).clone())
    }

    fn write_svg(&self, id: u32, root: bool, out: &mut String) {
        let Some(node) = self.nodes.get(&id) else {
            return;
        };

        match node.kind.as_str() {
            "raw" => return out.push_str(&escape(&node.text)),
            // The `<Svg>`'s own, and no part of the drawing.
            "tooltip" => return,
            _ => {}
        }

        out.push('<');
        out.push_str(&node.kind);

        // Without it the document is not SVG to what draws it.
        if root && !node.props.contains_key("xmlns") {
            out.push_str(r#" xmlns="http://www.w3.org/2000/svg""#);
        }

        for (name, value) in &node.props {
            let value = match value {
                Json::String(value) => escape(value),
                Json::Number(value) => value.to_string(),
                // The rest are ours: the events, the style.
                _ => continue,
            };

            if let Some(name) = attribute(name, root) {
                out.push_str(&format!(r#" {name}="{value}""#));
            }
        }

        out.push('>');

        for &child in &node.children {
            self.write_svg(child, false, out);
        }

        out.push_str(&format!("</{}>", node.kind));
    }

    /// Applies one commit from the reconciler: a list of `[op, id, ...args]`.
    pub fn commit(&mut self, commands: Json) {
        let mut menus = false;

        let Json::Array(commands) = commands else {
            return;
        };

        for mut command in commands {
            let id = |index: usize| command[index].as_u64().unwrap_or(0) as u32;

            // Checked before the command is applied, while a node being removed still exists.
            menus |= [id(1), id(2)].iter().any(|id| {
                self.nodes
                    .get(id)
                    .is_some_and(|node| node.kind.contains("menu") && node.draw.is_none())
            });

            // What a right press opened, the first time anything is heard of one since.
            if let Some((view, None)) = self.menu.get()
                && matches!(command[0].as_str(), Some("create" | "props"))
                && (command[2] == "anchored"
                    || self
                        .nodes
                        .get(&id(1))
                        .is_some_and(|node| node.kind == "anchored"))
            {
                self.menu.set(Some((view, Some(id(1)))));
            }

            match command[0].as_str().unwrap_or_default() {
                "create" => {
                    let kind = command[2].as_str().unwrap_or_default().to_owned();
                    self.nodes.insert(
                        id(1),
                        Node {
                            draw: self.draws.get(&kind).copied(),
                            kind,
                            ..Default::default()
                        },
                    );
                }
                "props" => {
                    let id = id(1);

                    self.set_props(id, command[2].take());
                }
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
    }

    /// Every change to a node is made here.
    fn update(&mut self, id: u32, change: impl FnOnce(&mut Node)) {
        if let Some(node) = self.nodes.get_mut(&id) {
            change(node);
        }

        self.touch(id);
    }

    /// Something about a node is to show: its window is drawn again, and the drawing it is part
    /// of, if it is part of one, is written out again.
    pub fn touch(&mut self, mut id: u32) {
        while let Some(node) = self.nodes.get_mut(&id) {
            node.document.take();

            match node.parent {
                Some(parent) if parent != ROOT => id = parent,
                _ => break,
            }
        }

        self.dirty.insert(id);
    }

    fn set_props(&mut self, id: u32, props: Json) {
        let Json::Object(props) = props else { return };
        let follows = |state: &Self| {
            let node = state.nodes.get(&id);

            node.is_some_and(|node| node.flag("followTail"))
        };
        let followed = follows(self);

        self.update(id, |node| node.set_props(props));

        // One that is there goes to its end now, for the rows there to be made by the next frame.
        if !followed && follows(self) && self.scrolls.get_mut().contains_key(&id) {
            self.move_rows(id, |_| ());
        }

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
            self.kept.get_mut().remove(&id);
            self.focuses.get_mut().remove(&id);
            self.scrolls.get_mut().remove(&id);
            self.laid.get_mut().remove(&id);
            self.raised.get_mut().remove(&id);

            self.wanted.get_mut().retain(|&(wanted, _)| wanted != id);
            // The menu closed, or the view it was for went.
            if self
                .menu
                .get()
                .is_some_and(|(view, menu)| view == id || menu == Some(id))
            {
                self.menu.set(None);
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

fn strings(value: Option<Json>) -> Vec<String> {
    let Some(Json::Array(items)) = value else {
        return Vec::new();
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
        .filter_map(|mut item| {
            // `groupHover:card` is the hover of the group named `card`.
            let (state, group) = match item["s"].as_str().map(|state| state.split_once(':')) {
                Some(Some((state, group))) => (Some(state.to_owned()), Some(group.to_owned())),
                _ => (item["s"].as_str().map(str::to_owned), None),
            };

            Some(Rule {
                group,
                held: strings(Some(item["is"].take())),
                pseudo: match state.as_deref() {
                    Some("hover") => Some(Pseudo::Hover),
                    Some("active") => Some(Pseudo::Active),
                    Some("focus") => Some(Pseudo::Focus),
                    Some("focusVisible") => Some(Pseudo::FocusVisible),
                    Some("focusWithin") => Some(Pseudo::FocusWithin),
                    Some("disabled") => Some(Pseudo::Disabled),
                    Some("contextMenu") => Some(Pseudo::ContextMenu),
                    Some("groupHover") => Some(Pseudo::GroupHover),
                    Some("groupActive") => Some(Pseudo::GroupActive),
                    Some("groupDragOver") => Some(Pseudo::GroupDragOver),
                    Some("dragOver") => Some(Pseudo::DragOver),
                    Some("dragAccept") => Some(Pseudo::DragAccept),
                    Some("dragReject") => Some(Pseudo::DragReject),
                    // One this host does not know is never so, and not always.
                    Some(_) => return None,
                    None => None,
                },
                min_width: item["w"].as_f64().unwrap_or(0.) as f32,
                style: Rc::new(crate::style::parse(item["d"].take())),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_drag_told_apart_overrides_a_drag() {
        assert!(Pseudo::DragOver < Pseudo::DragAccept.min(Pseudo::DragReject));
    }

    #[test]
    fn an_image_by_its_url_is_warned_of_once_where_nothing_fetches_it() {
        let mut state = State::default();

        state.commit(json!([
            ["create", 1, "image"],
            ["create", 2, "image"],
            ["props", 1, { "src": "assets/logo.png" }],
            ["props", 2, { "src": "https://example.com/logo.png" }],
        ]));

        // A host that fetches has nothing to say.
        assert!(matches!(state.image(&state.nodes[&2]), Resource::Uri(_)));
        assert!(!state.offline.get());

        // One that does not says so for the first image it cannot fetch, and not for a file.
        state.offline.set(true);
        assert!(matches!(state.image(&state.nodes[&1]), Resource::Path(_)));
        assert!(state.offline.get());
        state.image(&state.nodes[&2]);
        assert!(!state.offline.get());
    }

    #[test]
    fn an_image_goes_to_a_data_uri_and_back() {
        let image = Image::from_bytes(ImageFormat::Png, vec![137, 80, 78, 71, 0, 255]);
        let uri = uri(&image);

        assert_eq!(uri, "data:image/png;base64,iVBORwD/");
        assert_eq!(embedded(&uri), Some(image));
        assert_eq!(embedded("assets/logo.png"), None);
        assert_eq!(embedded("data:text/plain;base64,aGk="), None);
    }

    #[test]
    fn an_svg_and_what_is_inside_it_are_one_document() {
        let mut state = State::default();

        state.commit(json!([
            ["create", 1, "svg"],
            ["create", 2, "g"],
            ["create", 3, "path"],
            ["create", 4, "title"],
            ["create", 5, "raw"],
            ["create", 6, "tooltip"],
            ["text", 5, "Cut & paste <now>"],
            ["append", 4, 5],
            ["append", 2, 4],
            ["append", 2, 3],
            ["append", 1, 2],
            ["append", 1, 6],
            // Ours are left out.
            ["props", 1, { "viewBox": "0 0 24 24", "tooltipDelay": 9, "style": [], "events": [] }],
            ["props", 2, { "fill": "none", "strokeWidth": 1.5, "xlinkHref": "#a", "className": "b" }],
            ["props", 3, { "d": "M5 12l5 5L20 7", "strokeLinecap": "round", "pathLength": 1 }],
        ]));

        assert_eq!(
            &*state.svg(1),
            concat!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">"#,
                r##"<g fill="none" stroke-width="1.5" href="#a" class="b">"##,
                "<title>Cut &amp; paste &lt;now&gt;</title>",
                r#"<path d="M5 12l5 5L20 7" stroke-linecap="round" pathLength="1"></path>"#,
                "</g></svg>"
            )
        );
    }

    #[test]
    fn a_change_is_in_the_window_it_is_made_in() {
        let mut state = State::default();

        state.commit(json!([
            ["create", 1, "window"],
            ["create", 2, "window"],
            ["create", 3, "view"],
            ["create", 4, "view"],
            ["append", 3, 4],
            ["append", 1, 3],
            ["append", ROOT, 1],
            ["append", ROOT, 2],
        ]));
        state.dirty.clear();

        state.commit(json!([["props", 4, { "id": "changed" }]]));
        assert_eq!(state.dirty, HashSet::from([1]));
        state.dirty.clear();

        state.commit(json!([["remove", 3, 4]]));
        assert!(state.dirty.contains(&1) && !state.dirty.contains(&2));
    }

    #[test]
    fn an_svg_is_written_out_again_only_when_something_in_it_changes() {
        let mut state = State::default();

        state.commit(json!([
            ["create", 9, "view"],
            ["create", 1, "svg"],
            ["create", 2, "g"],
            ["create", 3, "path"],
            ["append", 2, 3],
            ["append", 1, 2],
            ["append", 9, 1],
        ]));

        let first = state.svg(1);

        // Something else changed.
        state.commit(json!([["props", 9, { "id": "other" }]]));
        assert!(Rc::ptr_eq(&first, &state.svg(1)));

        // Something far inside it did, and then went.
        state.commit(json!([["props", 3, { "d": "M0 0" }]]));
        assert!(state.svg(1).contains("M0 0"));
        state.commit(json!([["remove", 2, 3]]));
        assert!(!state.svg(1).contains("path"));
    }

    #[test]
    fn a_view_has_its_context_menu_while_the_menu_is_there() {
        let mut state = State::default();
        let menu = |state: &State| state.menu.get();

        state.commit(json!([
            ["create", 1, "view"],
            ["append", 0, 1],
            ["create", 2, "anchored"],
            ["append", 0, 2],
        ]));

        // Its menu is the first one made after the press, and no other.
        state.menu.set(Some((1, None)));
        state.commit(json!([["create", 3, "view"], ["append", 0, 3]]));
        assert_eq!(menu(&state), Some((1, None)));
        state.commit(json!([["create", 4, "anchored"], ["append", 3, 4]]));
        state.commit(json!([["create", 5, "anchored"], ["append", 0, 5]]));
        assert_eq!(menu(&state), Some((1, Some(4))));
        state.commit(json!([["remove", 0, 5]]));
        assert_eq!(menu(&state), Some((1, Some(4))));
        // It closes with whatever it is inside.
        state.commit(json!([["remove", 0, 3]]));
        assert_eq!(menu(&state), None);

        // One that was already there and moves to the press is the menu too.
        state.menu.set(Some((1, None)));
        state.commit(json!([["props", 2, { "position": { "x": 1, "y": 2 } }]]));
        assert_eq!(menu(&state), Some((1, Some(2))));
        // And the view may go first.
        state.commit(json!([["remove", 0, 1]]));
        assert_eq!(menu(&state), None);
    }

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
