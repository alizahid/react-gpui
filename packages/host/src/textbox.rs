//! A text field, of one line or many. Its text lives here, in the host: typing never waits for
//! JavaScript, which hears of each change afterwards. If its `value` prop then disagrees, the prop
//! wins, and that is what makes a field controlled. Adapted from GPUI's `input` example.

use std::{
    mem,
    ops::Range,
    time::{Duration, Instant},
};

use gpui::{
    App, AvailableSpace, Bounds, ClipboardItem, ContentMask, Context, Element, ElementId,
    ElementInputHandler, Entity, EntityInputHandler, FocusHandle, GlobalElementId,
    InspectorElementId, KeyDownEvent, LayoutId, MouseDownEvent, Pixels, Point, ScrollEvent,
    SharedString, Style, Subscription, Task, TextAlign, TextRun, UTF16Selection, UnderlineStyle,
    Window, WrappedLine, actions, fill, point, px, relative, rgba, size,
};
use serde_json::{Value as Json, json};
use unicode_segmentation::UnicodeSegmentation;

use crate::tree::Node;

/// What a secure field shows in place of each character.
const BULLET: char = '•';
const CARET: Pixels = px(1.5);
/// How much of a row's end is painted as selected when the line break after it is.
const BREAK: Pixels = px(4.);
/// How long the caret is lit and then dark, and how long it stays lit after it moves.
const BLINK: Duration = Duration::from_millis(500);
/// How many edits a field can undo.
const HISTORY: usize = 100;

// What the Edit menu and its shortcuts ask of the field that has the keyboard.
actions!(react_gpui, [Undo, Redo, Cut, Copy, Paste, SelectAll]);

/// A field's text and selection at a moment an edit can go back to.
// ponytail: a whole copy of the text for each step; store the edits themselves if fields get long.
type Snapshot = (String, Range<usize>, bool);

pub struct TextBox {
    node: u32,
    pub focus: FocusHandle,
    content: String,
    placeholder: SharedString,
    secure: bool,
    /// Byte offsets into `content`, as are `marked` and every offset below unless it says UTF-16.
    selected: Range<usize>,
    /// Whether the caret is at the start of the selection rather than its end.
    reversed: bool,
    /// Text an input method is still composing.
    marked: Option<Range<usize>>,
    /// Where a drag that is under way began: a place in the text, or the word a double click
    /// selected, which the drag then extends a word at a time.
    selecting: Option<Range<usize>>,
    multiline: bool,
    /// Whether a multi-line field is as tall as its text.
    resize: bool,
    /// Where Up and Down are heading, kept while they are the only keys pressed, so that the caret
    /// comes back to its column after passing through a shorter row.
    column: Option<Pixels>,
    /// Whether the caret has moved since the last frame, and is to be scrolled into view.
    reveal: bool,
    laid: Laid,
    undo: Vec<Snapshot>,
    redo: Vec<Snapshot>,
    /// The run of typing or of deleting that the last edit was part of, and where it left off: an
    /// edit that carries on from there is undone together with it.
    run: Option<(bool, usize)>,
    /// Whether the caret is in the lit half of its blink, and when it last moved: it stays lit
    /// for a moment after that.
    lit: bool,
    moved: Instant,
    /// Turns `lit` over and repaints, for as long as the field has the keyboard.
    // ponytail: that repaints the whole window twice a second; give the caret a layer of its own
    // if that ever shows up in a profile.
    blinking: Option<Task<()>>,
    _subscriptions: [Subscription; 2],
}

impl TextBox {
    pub fn new(node: u32, props: &Node, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle().tab_stop(true);
        let text = |name: &str| props.props.get(name).and_then(Json::as_str);
        let content = text("value")
            .or(text("defaultValue"))
            .unwrap_or_default()
            .to_owned();

        // GPUI is told before the listeners below are listening, so `onFocus` is not heard:
        // it is sent after the frame, if the field still has the keyboard. A window that is not
        // yet in front gets it from the listener, when it comes to the front.
        if props.flag("autoFocus") {
            window.focus(&focus, cx);
            cx.defer_in(window, |this, window, cx| {
                if this.blinking.is_none()
                    && this.focus.is_focused(window)
                    && window.is_window_active()
                {
                    this.focused(window, cx);
                }
            });
        }

        Self {
            node,
            selected: content.len()..content.len(),
            content,
            placeholder: SharedString::default(),
            secure: false,
            reversed: false,
            marked: None,
            selecting: None,
            multiline: false,
            resize: false,
            column: None,
            // A field starts at the top left of its text, wherever its caret is.
            reveal: false,
            laid: Laid::default(),
            undo: Vec::new(),
            redo: Vec::new(),
            run: None,
            lit: true,
            moved: Instant::now(),
            blinking: None,
            _subscriptions: [
                cx.on_focus(&focus, window, Self::focused),
                cx.on_blur(&focus, window, |this, window, cx| {
                    this.selecting = None;
                    this.blinking = None;
                    this.emit(cx, "blur");
                    window.refresh();
                }),
            ],
            focus,
        }
    }

    /// The field has the keyboard: its caret blinks, and JavaScript is told.
    fn focused(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.moved = Instant::now();
        self.blinking = Some(cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(BLINK).await;

                let blinked = cx.update(|window, cx| {
                    window.refresh();
                    this.update(cx, |this, _| this.lit = !this.lit).is_ok()
                });

                if !matches!(blinked, Ok(true)) {
                    break;
                }
            }
        }));
        self.emit(cx, "focus");
    }

    /// Takes what the node's props say, every frame. A `value` that differs from the text wins:
    /// after a change JavaScript either set it to the new text, or left it, which undoes the change.
    pub fn sync(&mut self, node: &Node) {
        let text = |name: &str| node.props.get(name).and_then(Json::as_str);

        self.multiline = node.flag("multiline");
        self.resize = node.flag("autoResize");
        // A secure field is one line.
        self.secure = node.flag("secure") && !self.multiline;

        if self.placeholder.as_ref() != text("placeholder").unwrap_or_default() {
            self.placeholder = text("placeholder").unwrap_or_default().to_owned().into();
        }

        if let Some(value) = text("value").filter(|&value| value != self.content) {
            self.content = value.to_owned();
            self.marked = None;
            self.undo.clear();
            self.redo.clear();
            self.run = None;

            if ![self.selected.start, self.selected.end]
                .iter()
                .all(|&offset| value.is_char_boundary(offset))
            {
                self.selected = value.len()..value.len();
            }
        }
    }

    /// Tells JavaScript, once this update is over: its handler may commit, which borrows the tree.
    fn emit(&self, cx: &mut Context<Self>, kind: &'static str) {
        let event = json!({ "id": self.node, "type": kind, "value": self.content });

        cx.defer(move |cx| crate::host::emit(cx, "event", event));
    }

    /// Notes that the caret has moved: it is scrolled into view and stays lit for a moment.
    fn touch(&mut self) {
        self.reveal = true;
        self.moved = Instant::now();
    }

    /// Keeps the text and selection as they are, for undo to come back to.
    fn checkpoint(&mut self) {
        self.undo
            .push((self.content.clone(), self.selected.clone(), self.reversed));
        self.redo.clear();

        if self.undo.len() > HISTORY {
            self.undo.remove(0);
        }
    }

    /// Goes back to before the last edit, or forward again to after it.
    fn step(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        let (from, to) = if back {
            (&mut self.undo, &mut self.redo)
        } else {
            (&mut self.redo, &mut self.undo)
        };
        let Some((content, selected, reversed)) = from.pop() else {
            return;
        };

        to.push((
            mem::replace(&mut self.content, content),
            mem::replace(&mut self.selected, selected),
            mem::replace(&mut self.reversed, reversed),
        ));
        self.marked = None;
        self.run = None;
        self.column = None;
        self.touch();
        self.emit(cx, "change");
        window.notify_text_input_changed(&self.focus);
        window.refresh();
    }

    pub fn undo(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.step(true, window, cx);
    }

    pub fn redo(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.step(false, window, cx);
    }

    pub fn select_all(&mut self, window: &mut Window, _: &mut Context<Self>) {
        self.move_to(0, window);
        self.select_to(self.content.len(), window);
    }

    // A secure field is not copied from.
    pub fn copy(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        if !self.secure && !self.selected.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(
                self.content[self.selected.clone()].to_owned(),
            ));
        }
    }

    pub fn cut(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.secure && !self.selected.is_empty() {
            self.copy(window, cx);
            self.insert("", window, cx);
        }
    }

    pub fn paste(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            let text = text.replace("\r\n", "\n").replace('\r', "\n");
            let text = if self.multiline {
                text
            } else {
                text.replace('\n', " ")
            };

            self.insert(&text, window, cx);
        }
    }

    fn caret(&self) -> usize {
        if self.reversed {
            self.selected.start
        } else {
            self.selected.end
        }
    }

    fn move_to(&mut self, offset: usize, window: &mut Window) {
        // Moving the caret ends a run of typing, even when it comes back to where it was.
        self.run = None;
        self.selected = offset..offset;
        self.reversed = false;
        self.touch();
        window.notify_text_selection_changed(&self.focus);
        window.refresh();
    }

    fn select_to(&mut self, offset: usize, window: &mut Window) {
        self.run = None;

        if self.reversed {
            self.selected.start = offset;
        } else {
            self.selected.end = offset;
        }

        if self.selected.end < self.selected.start {
            self.reversed = !self.reversed;
            self.selected = self.selected.end..self.selected.start;
        }

        self.touch();
        window.notify_text_selection_changed(&self.focus);
        window.refresh();
    }

    /// Replaces the selection, as typing does.
    fn insert(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.replace_text_in_range(None, text, window, cx);
    }

    /// The last place on a row the caret can be. Where the line wrapped that is before the row's
    /// last character, as the place after it is the start of the row below.
    // ponytail: so End stops one character short on a wrapped row; a caret that remembers which
    // of the two rows it is on fixes that.
    fn stop(&self, row: &Row) -> usize {
        if row.soft {
            previous_grapheme(&self.content, row.end).max(row.start)
        } else {
            row.end
        }
    }

    /// Where an arrow key, Home or End takes the caret. `word` and `line` are the modifiers that
    /// widen the step: Option and Command on macOS, Control and nothing elsewhere.
    fn target(&mut self, key: &str, word: bool, line: bool) -> usize {
        let (caret, text, laid) = (self.caret(), self.content.as_str(), &self.laid);
        // A secure field does not give away where its words are.
        let word = word && !self.secure;
        let shown = self.shown_offset(caret);
        let index = laid.row(shown);
        // An empty field's rows are its placeholder's.
        let row = laid.rows.get(index).filter(|_| !text.is_empty());

        match key {
            "left" if word => previous_word(text, caret),
            "right" if word => next_word(text, caret),
            "left" if !line => previous_grapheme(text, caret),
            "right" if !line => next_grapheme(text, caret),
            "left" | "home" => row.map_or(0, |row| self.content_offset(row.start)),
            "right" | "end" => row.map_or(text.len(), |row| self.content_offset(self.stop(row))),
            "up" if line => 0,
            "down" if line => text.len(),
            // Up and Down go to the row above or below, and past the first or last to the end.
            _ => {
                let by = if key == "up" { -1 } else { 1 };
                let x = self
                    .column
                    .or(row.map(|row| laid.x(row, shown)))
                    .unwrap_or_default();
                let next = row
                    .and(index.checked_add_signed(by))
                    .and_then(|index| laid.rows.get(index));
                let target = match next {
                    Some(row) => self.content_offset(laid.offset(row, x).min(self.stop(row))),
                    None if key == "up" => 0,
                    None => text.len(),
                };

                self.column = Some(x);
                target
            }
        }
    }

    /// Handles an editing key, and says whether it was one. Anything else is left to the system,
    /// which turns it into text.
    pub fn key(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let modifiers = event.keystroke.modifiers;
        let mac = cfg!(target_os = "macos");
        let command = if mac {
            modifiers.platform
        } else {
            modifiers.control
        };
        let word = if mac {
            modifiers.alt
        } else {
            modifiers.control
        };
        let line = mac && modifiers.platform;
        let key = event.keystroke.key.as_str();

        if !matches!(key, "up" | "down") {
            self.column = None;
        }

        match key {
            "left" | "right" | "home" | "end" | "up" | "down" => {
                let plain = matches!(key, "left" | "right") && !word && !line;

                if modifiers.shift {
                    let target = self.target(key, word, line);

                    self.select_to(target, window);
                } else if plain && !self.selected.is_empty() {
                    // An arrow on its own leaves a selection at the end it points to.
                    let end = if key == "left" {
                        self.selected.start
                    } else {
                        self.selected.end
                    };

                    self.move_to(end, window);
                } else {
                    let target = self.target(key, word, line);

                    self.move_to(target, window);
                }
            }
            "backspace" | "delete" => {
                // With nothing selected, what goes is what lies between the caret and where the
                // key would take it. It is not selected first, so that undo brings the caret back.
                let range = if self.selected.is_empty() {
                    let direction = if key == "backspace" { "left" } else { "right" };
                    let (caret, target) = (self.caret(), self.target(direction, word, line));

                    caret.min(target)..caret.max(target)
                } else {
                    self.selected.clone()
                };

                self.replace_text_in_range(Some(self.to_utf16(&range)), "", window, cx);
            }
            // In a multi-line field Return starts a line, and submits with Command or Control.
            "enter" if self.multiline && !command => self.insert("\n", window, cx),
            "enter" => self.emit(cx, "submit"),
            // What the keyboard moves to is brought into view, as it is from the window's Tab.
            "tab" => {
                if modifiers.shift {
                    window.focus_prev(cx);
                } else {
                    window.focus_next(cx);
                }

                crate::scroll::follow(window);
            }
            _ => return false,
        }

        // A field of one line has nowhere to go up or down to, so those are for what is
        // around it too, such as a list it searches.
        self.multiline || !matches!(key, "up" | "down")
    }

    pub fn mouse_down(&mut self, event: &MouseDownEvent, window: &mut Window) {
        let offset = self.offset_at(event.position);

        self.column = None;

        self.selecting = match event.click_count {
            1 => {
                if event.modifiers.shift {
                    self.select_to(offset, window);
                } else {
                    self.move_to(offset, window);
                }

                // The end of the selection that stays where it is.
                let fixed = if self.reversed {
                    self.selected.end
                } else {
                    self.selected.start
                };

                Some(fixed..fixed)
            }
            2 if !self.secure => {
                let word = word_at(&self.content, offset);

                self.move_to(word.start, window);
                self.select_to(word.end, window);

                Some(word)
            }
            _ => {
                self.move_to(0, window);
                self.select_to(self.content.len(), window);

                None
            }
        };
    }

    // ponytail: a drag is followed only while the pointer is over the field; listen on the window
    // if selecting past its edges matters.
    pub fn mouse_move(&mut self, position: Point<Pixels>, window: &mut Window) {
        if let Some(anchor) = &self.selecting {
            (self.selected, self.reversed) =
                dragged(&self.content, anchor, self.offset_at(position));
            self.touch();
            window.notify_text_selection_changed(&self.focus);
            window.refresh();
        }
    }

    pub fn mouse_up(&mut self) {
        self.selecting = None;
    }

    /// Scrolls a multi-line field, and says whether there was anywhere to scroll to: if not, the
    /// wheel is left to whatever the field is in.
    pub fn wheel(&mut self, event: &ScrollEvent, window: &mut Window) -> bool {
        let laid = &mut self.laid;
        let most = laid.line_height * laid.rows.len() as f32 - laid.bounds.size.height;
        let next = (laid.scroll.y - event.delta.pixel_delta(laid.line_height).y)
            .min(most)
            .max(px(0.));
        let moved = self.multiline && next != laid.scroll.y;

        if moved {
            laid.scroll.y = next;
            window.refresh();
        }

        moved
    }

    fn offset_at(&self, position: Point<Pixels>) -> usize {
        let laid = &self.laid;

        if self.content.is_empty() || laid.rows.is_empty() {
            return 0;
        }

        // A press above the first row or below the last counts as one on it.
        let at = position - laid.bounds.origin + laid.scroll;
        let index = ((at.y / laid.line_height).max(0.) as usize).min(laid.rows.len() - 1);
        let row = &laid.rows[index];

        self.content_offset(laid.offset(row, at.x).min(self.stop(row)))
    }

    /// The text as painted: itself, or a bullet for each character of a secure field. A line break
    /// in a single-line field is painted as a space, which is as many bytes.
    fn shown(&self) -> String {
        if self.secure {
            BULLET.to_string().repeat(self.content.chars().count())
        } else if self.multiline {
            self.content.clone()
        } else {
            self.content.replace(['\n', '\r'], " ")
        }
    }

    /// What the field paints: its text, or its placeholder while it has none.
    pub(crate) fn text(&self) -> SharedString {
        if self.content.is_empty() {
            self.placeholder.clone()
        } else {
            self.shown().into()
        }
    }

    /// An offset into the text as an offset into what is painted.
    fn shown_offset(&self, offset: usize) -> usize {
        if self.secure {
            self.content[..offset].chars().count() * BULLET.len_utf8()
        } else {
            offset
        }
    }

    fn content_offset(&self, offset: usize) -> usize {
        if self.secure {
            self.content
                .char_indices()
                .nth(offset / BULLET.len_utf8())
                .map_or(self.content.len(), |(index, _)| index)
        } else {
            offset
        }
    }

    /// The range an input method means: the one it names, else what it is composing, else the
    /// selection.
    fn range(&self, utf16: Option<Range<usize>>) -> Range<usize> {
        utf16
            .map(|range| {
                from_utf16(&self.content, range.start)..from_utf16(&self.content, range.end)
            })
            .or(self.marked.clone())
            .unwrap_or(self.selected.clone())
    }

    fn to_utf16(&self, range: &Range<usize>) -> Range<usize> {
        to_utf16(&self.content, range.start)..to_utf16(&self.content, range.end)
    }
}

fn previous_grapheme(text: &str, offset: usize) -> usize {
    text.grapheme_indices(true)
        .rev()
        .find_map(|(index, _)| (index < offset).then_some(index))
        .unwrap_or(0)
}

fn next_grapheme(text: &str, offset: usize) -> usize {
    text.grapheme_indices(true)
        .find_map(|(index, _)| (index > offset).then_some(index))
        .unwrap_or(text.len())
}

/// The start of the word before `offset`, skipping any space and punctuation on the way.
fn previous_word(text: &str, offset: usize) -> usize {
    text.unicode_word_indices()
        .rev()
        .find_map(|(index, _)| (index < offset).then_some(index))
        .unwrap_or(0)
}

/// The end of the word after `offset`.
fn next_word(text: &str, offset: usize) -> usize {
    text.unicode_word_indices()
        .map(|(index, word)| index + word.len())
        .find(|&end| end > offset)
        .unwrap_or(text.len())
}

/// Whether an edit carries on a run of typing or of deleting, so that undo takes them together.
/// Typing carries on from where the last character went, up to a line break; deleting from where
/// the last deletion was, in either direction.
fn continues(run: Option<(bool, usize)>, range: &Range<usize>, text: &str) -> bool {
    match run {
        Some((true, at)) => range.is_empty() && range.start == at && !text.contains('\n'),
        Some((false, at)) => text.is_empty() && (range.end == at || range.start == at),
        None => false,
    }
}

/// The word at `offset`, or the one before it if that is between words.
fn word_at(text: &str, offset: usize) -> Range<usize> {
    let start = previous_word(text, next_grapheme(text, offset));

    start..next_word(text, start)
}

/// What a drag from `anchor` to `offset` selects, and whether the caret is at its start. A drag
/// that began with a double click, whose anchor is a word, takes whole words.
fn dragged(text: &str, anchor: &Range<usize>, offset: usize) -> (Range<usize>, bool) {
    let to = if anchor.is_empty() {
        offset..offset
    } else {
        word_at(text, offset)
    };

    (
        anchor.start.min(to.start)..anchor.end.max(to.end),
        to.start < anchor.start,
    )
}

/// Input methods count in UTF-16 code units; Rust strings in UTF-8 bytes.
fn from_utf16(text: &str, offset: usize) -> usize {
    let mut units = 0;

    text.char_indices()
        .find_map(|(index, character)| {
            let found = units >= offset;

            units += character.len_utf16();
            found.then_some(index)
        })
        .unwrap_or(text.len())
}

fn to_utf16(text: &str, offset: usize) -> usize {
    text[..offset].encode_utf16().count()
}

impl EntityInputHandler for TextBox {
    fn text_for_range(
        &mut self,
        range_utf16: Range<usize>,
        actual_range: &mut Option<Range<usize>>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<String> {
        let range = self.range(Some(range_utf16));

        actual_range.replace(self.to_utf16(&range));

        Some(self.content[range].to_owned())
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        Some(UTF16Selection {
            range: self.to_utf16(&self.selected),
            reversed: self.reversed,
        })
    }

    fn marked_text_range(&self, _: &mut Window, _: &mut Context<Self>) -> Option<Range<usize>> {
        self.marked.as_ref().map(|range| self.to_utf16(range))
    }

    fn unmark_text(&mut self, window: &mut Window, _: &mut Context<Self>) {
        self.marked = None;
        window.notify_text_input_changed(&self.focus);
        window.refresh();
    }

    fn replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = self.range(range_utf16);
        let end = range.start + text.len();

        // What an input method was composing has its checkpoint from before it began.
        if self.marked.is_none() && !continues(self.run, &range, text) {
            self.checkpoint();
        }

        self.run = Some(if text.is_empty() {
            (false, range.start)
        } else {
            (true, end)
        });
        self.content.replace_range(range, text);
        self.selected = end..end;
        self.reversed = false;
        self.marked = None;
        self.column = None;
        self.touch();
        self.emit(cx, "change");
        window.notify_text_input_changed(&self.focus);
        window.refresh();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        text: &str,
        selected_utf16: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = self.range(range_utf16);
        let (start, end) = (range.start, range.start + text.len());

        if self.marked.is_none() {
            self.checkpoint();
        }

        self.run = None;
        self.content.replace_range(range, text);
        self.marked = (!text.is_empty()).then_some(start..end);
        // The selection it asks for is counted from the start of the text it is composing.
        self.selected = selected_utf16.map_or(end..end, |selected| {
            start + from_utf16(text, selected.start)..start + from_utf16(text, selected.end)
        });
        self.reversed = false;
        self.column = None;
        self.touch();
        self.emit(cx, "change");
        window.notify_text_input_changed(&self.focus);
        window.refresh();
    }

    /// Where on screen a range is, which is where the input method puts its candidates.
    fn bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let range = self.range(Some(range_utf16));
        let laid = &self.laid;
        let start = laid.position(self.shown_offset(range.start));
        let end = laid.position(self.shown_offset(range.end));
        // A range that runs over several rows is given as the start of its first.
        let width = if start.y == end.y {
            end.x - start.x
        } else {
            px(0.)
        };

        Some(Bounds::new(
            bounds.origin + start,
            size(width, laid.line_height),
        ))
    }

    fn character_index_for_point(
        &mut self,
        point: Point<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<usize> {
        Some(to_utf16(&self.content, self.offset_at(point)))
    }
}

/// One row of text as painted: a line of the text, or a part of one that wrapped. Its offsets are
/// bytes into the painted text.
#[derive(Debug, PartialEq)]
struct Row {
    /// Which of the text's lines it is a part of, and the offset that line starts at.
    line: usize,
    base: usize,
    start: usize,
    end: usize,
    /// Whether it ends where the line wrapped, rather than where the line ended.
    soft: bool,
    /// Where it starts within its line, had that never wrapped.
    from: Pixels,
    /// How far `textAlign` pushes it to the right.
    shift: Pixels,
    top: Pixels,
}

/// Splits lines into rows. A line is given as its breaks: the offset and the x of its start, of
/// each place it wrapped, and of its end. `push` is the share of a row's spare room that
/// `textAlign` puts on its left.
fn rows(
    lines: impl IntoIterator<Item = Vec<(usize, Pixels)>>,
    line_height: Pixels,
    room: Pixels,
    push: f32,
) -> Vec<Row> {
    let (mut rows, mut base) = (Vec::new(), 0);

    for (line, breaks) in lines.into_iter().enumerate() {
        for (index, pair) in breaks.windows(2).enumerate() {
            let ((start, from), (end, to)) = (pair[0], pair[1]);
            let top = line_height * rows.len() as f32;

            rows.push(Row {
                line,
                base,
                start: base + start,
                end: base + end,
                soft: index + 2 < breaks.len(),
                from,
                shift: (room - (to - from)) * push,
                top,
            });
        }

        // The line break is a byte of its own.
        base += breaks.last().map_or(0, |&(end, _)| end) + 1;
    }

    rows
}

/// The text as it was last painted, for turning an offset into a position and back.
#[derive(Default)]
pub struct Laid {
    lines: Vec<WrappedLine>,
    rows: Vec<Row>,
    align: TextAlign,
    line_height: Pixels,
    bounds: Bounds<Pixels>,
    /// How far the text is scrolled: sideways in a single-line field, down in a multi-line one.
    scroll: Point<Pixels>,
}

impl Laid {
    /// The row an offset is on. Where a line wrapped, that is the row below.
    fn row(&self, offset: usize) -> usize {
        self.rows
            .iter()
            .rposition(|row| row.start <= offset)
            .unwrap_or(0)
    }

    /// Where an offset is along its row, from the left of the field before any scrolling.
    fn x(&self, row: &Row, offset: usize) -> Pixels {
        let line = &self.lines[row.line].unwrapped_layout;

        row.shift + line.x_for_index(offset.clamp(row.start, row.end) - row.base) - row.from
    }

    /// The offset on a row that is closest to an x.
    fn offset(&self, row: &Row, x: Pixels) -> usize {
        let line = &self.lines[row.line].unwrapped_layout;

        (row.base + line.closest_index_for_x(x - row.shift + row.from)).clamp(row.start, row.end)
    }

    /// Where an offset is, from the top left of the field as it is scrolled.
    fn position(&self, offset: usize) -> Point<Pixels> {
        let place = self
            .rows
            .get(self.row(offset))
            .map_or(Point::default(), |row| point(self.x(row, offset), row.top));

        place - self.scroll
    }
}

/// Paints a text box's text, selection and caret, and takes the keyboard for it while it is focused.
pub struct TextBoxElement(pub Entity<TextBox>);

impl Element for TextBoxElement {
    type RequestLayoutState = ();
    type PrepaintState = Laid;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let input = self.0.read(cx);
        let (multiline, resize, text) = (input.multiline, input.resize, input.text());
        let line_height = window.line_height();
        let mut layout = Style::default();

        layout.size.width = relative(1.).into();

        if !multiline {
            layout.size.height = line_height.into();

            return (window.request_layout(layout, [], cx), ());
        }

        // A multi-line field fills the box it is in, however tall that is, and scrolls the text
        // that does not fit. Left to itself it is two rows tall, as a browser's is.
        layout.min_size.height = px(0.).into();
        layout.flex_grow = 1.;

        if !resize {
            layout.size.height = (line_height * 2.).into();

            return (window.request_layout(layout, [], cx), ());
        }

        // With `autoResize` it is as tall as its text instead, until the box stops it growing.

        let style = window.text_style();
        let font_size = style.font_size.to_pixels(window.rem_size());
        let run = TextRun {
            len: text.len(),
            font: style.font(),
            color: style.color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let measure = move |known: gpui::Size<Option<Pixels>>,
                            available: gpui::Size<AvailableSpace>,
                            window: &mut Window,
                            _: &mut App| {
            let width = known.width.or(match available.width {
                AvailableSpace::Definite(width) => Some(width),
                _ => None,
            });
            let lines = window
                .text_system()
                .shape_text(
                    text.clone(),
                    font_size,
                    std::slice::from_ref(&run),
                    width.map(|width| (width - CARET).max(px(0.))),
                    None,
                )
                .unwrap_or_default();
            let rows: usize = lines
                .iter()
                .map(|line| line.wrap_boundaries().len() + 1)
                .sum();

            size(width.unwrap_or_default(), line_height * rows as f32)
        };

        (window.request_measured_layout(layout, measure), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Laid {
        let input = self.0.read(cx);
        let style = window.text_style();
        let empty = input.content.is_empty();
        let text = input.text();
        let run = TextRun {
            len: text.len(),
            font: style.font(),
            color: if empty {
                style.color.opacity(0.5)
            } else {
                style.color
            },
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        // What an input method is composing is underlined.
        let marked = input
            .marked
            .as_ref()
            .map(|range| input.shown_offset(range.start)..input.shown_offset(range.end));
        let runs = match marked {
            Some(marked) => vec![
                TextRun {
                    len: marked.start,
                    ..run.clone()
                },
                TextRun {
                    len: marked.len(),
                    underline: Some(UnderlineStyle {
                        color: Some(run.color),
                        thickness: px(1.),
                        wavy: false,
                    }),
                    ..run.clone()
                },
                TextRun {
                    len: text.len() - marked.end,
                    ..run
                },
            ],
            None => vec![run],
        };
        let runs: Vec<_> = runs.into_iter().filter(|run| run.len > 0).collect();
        // The caret has room after the last character of a full row.
        let room = (bounds.size.width - CARET).max(px(0.));
        let line_height = window.line_height();
        let lines = window
            .text_system()
            .shape_text(
                text,
                style.font_size.to_pixels(window.rem_size()),
                &runs,
                input.multiline.then_some(room),
                None,
            )
            .unwrap_or_default()
            .into_vec();
        // A single line too long for its field starts at the left and scrolls; `textAlign` is for
        // one that fits. Only text is that long with a caret in it: a placeholder stays put.
        let width = lines
            .first()
            .map_or(px(0.), |line| line.unwrapped_layout.width);
        let long = !input.multiline && width > room;
        let align = if long {
            TextAlign::Left
        } else {
            style.text_align
        };
        let breaks = lines.iter().map(|line| {
            let layout = &line.unwrapped_layout;
            let wraps = line.wrap_boundaries().iter().map(|wrap| {
                let glyph = &layout.runs[wrap.run_ix].glyphs[wrap.glyph_ix];

                (glyph.index, glyph.position.x)
            });

            [(0, px(0.))]
                .into_iter()
                .chain(wraps)
                .chain([(line.len(), layout.width)])
                .collect()
        });
        let push = match align {
            TextAlign::Left => 0.,
            TextAlign::Center => 0.5,
            TextAlign::Right => 1.,
        };
        let rows = rows(breaks, line_height, room, push);
        let mut laid = Laid {
            lines,
            rows,
            align,
            line_height,
            bounds,
            scroll: Point::default(),
        };

        // Scrolled just far enough to bring the caret into view when it has moved, and never past
        // the end of the text.
        let caret = laid.position(input.shown_offset(input.caret()));
        let mut scroll = input.laid.scroll;
        let most = point(
            if long && !empty { width - room } else { px(0.) },
            line_height * laid.rows.len() as f32 - bounds.size.height,
        );

        if input.reveal {
            scroll.x = scroll.x.max(caret.x - room).min(caret.x);
            scroll.y = scroll
                .y
                .max(caret.y + line_height - bounds.size.height)
                .min(caret.y);
        }

        laid.scroll = point(
            scroll.x.min(most.x).max(px(0.)),
            scroll.y.min(most.y).max(px(0.)),
        );

        laid
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        laid: &mut Laid,
        window: &mut Window,
        cx: &mut App,
    ) {
        let input = self.0.read(cx);
        let focus = input.focus.clone();
        let focused = focus.is_focused(window);
        let color = window.text_style().color;
        let (start, end, caret) = (
            input.shown_offset(input.selected.start),
            input.shown_offset(input.selected.end),
            input.shown_offset(input.caret()),
        );
        // The caret shows in the window that has the keyboard only, as the blink runs there only:
        // GPUI counts a field in a window behind another as blurred.
        let lit = window.is_window_active() && (input.lit || input.moved.elapsed() < BLINK);
        let origin = bounds.origin - laid.scroll;
        let line_height = laid.line_height;
        // Rows are aligned within the same width they were wrapped to.
        let room = size((bounds.size.width - CARET).max(px(0.)), px(0.));

        window.handle_input(&focus, ElementInputHandler::new(bounds, self.0.clone()), cx);
        window.with_content_mask(Some(ContentMask { bounds }), |window| {
            if focused && start < end {
                for row in &laid.rows {
                    let (from, to) = (start.max(row.start), end.min(row.end));

                    if from > to {
                        continue;
                    }

                    // A selected line break shows as a sliver past the end of its row.
                    let sliver = if end > row.end && !row.soft {
                        BREAK
                    } else {
                        px(0.)
                    };
                    let (left, right) = (laid.x(row, from), laid.x(row, to) + sliver);

                    window.paint_quad(fill(
                        Bounds::new(
                            origin + point(left, row.top),
                            size(right - left, line_height),
                        ),
                        rgba(0x3b82_f666),
                    ));
                }
            }

            // ponytail: every line is painted, also those scrolled out of sight; skip them if a
            // long text is slow.
            let mut top = origin.y;

            for line in &laid.lines {
                line.paint(
                    point(origin.x, top),
                    line_height,
                    laid.align,
                    Some(Bounds::new(origin, room)),
                    window,
                    cx,
                )
                .ok();

                top += line_height * (line.wrap_boundaries().len() + 1) as f32;
            }

            if focused && start == end && lit {
                window.paint_quad(fill(
                    Bounds::new(
                        bounds.origin + laid.position(caret),
                        size(CARET, line_height),
                    ),
                    color,
                ));
            }
        });

        let laid = std::mem::take(laid);

        self.0.update(cx, |input, _| {
            input.laid = laid;
            input.reveal = false;
        });
    }
}

#[cfg(test)]
mod tests {
    use gpui::px;

    use super::{
        Laid, continues, dragged, from_utf16, next_grapheme, next_word, previous_grapheme,
        previous_word, rows, to_utf16,
    };

    #[test]
    fn typing_and_deleting_run_on_into_one_step_of_undo() {
        // Typing left off at 5: the next character there carries on, one elsewhere does not,
        // nor does a line break, nor typing over a selection.
        assert!(continues(Some((true, 5)), &(5..5), "a"));
        assert!(!continues(Some((true, 5)), &(2..2), "a"));
        assert!(!continues(Some((true, 5)), &(5..5), "\n"));
        assert!(!continues(Some((true, 5)), &(3..5), "a"));

        // Deleting left off at 5: Backspace takes what ends there, Delete what starts there.
        assert!(continues(Some((false, 5)), &(4..5), ""));
        assert!(continues(Some((false, 5)), &(5..6), ""));
        assert!(!continues(Some((false, 5)), &(1..2), ""));

        // A deletion does not carry on typing, nor typing a deletion, nor anything the first edit.
        assert!(!continues(Some((true, 5)), &(4..5), ""));
        assert!(!continues(Some((false, 5)), &(5..5), "a"));
        assert!(!continues(None, &(0..0), "a"));
    }

    #[test]
    fn a_drag_extends_the_selection_by_characters_or_by_words() {
        let text = "one two three";

        // From a single click between "t" and "w", to either side of it.
        assert_eq!(dragged(text, &(5..5), 9), (5..9, false));
        assert_eq!(dragged(text, &(5..5), 2), (2..5, true));

        // From a double click on "two": into "three", into "one", and back within "two".
        assert_eq!(dragged(text, &(4..7), 10), (4..13, false));
        assert_eq!(dragged(text, &(4..7), 1), (0..7, true));
        assert_eq!(dragged(text, &(4..7), 5), (4..7, false));
    }

    #[test]
    fn lines_split_into_rows_where_they_wrap() {
        // "one two\nsix": the first line wraps before "two", in a field 100 wide and centred.
        let breaks = vec![
            vec![(0, px(0.)), (4, px(40.)), (7, px(70.))],
            vec![(0, px(0.)), (3, px(30.))],
        ];
        let laid = Laid {
            rows: rows(breaks, px(20.), px(100.), 0.5),
            ..Laid::default()
        };
        let row = |index: usize| {
            let row = &laid.rows[index];

            (row.start, row.end, row.soft, row.shift, row.top)
        };

        assert_eq!(row(0), (0, 4, true, px(30.), px(0.)));
        assert_eq!(row(1), (4, 7, false, px(35.), px(20.)));
        // The second line starts a byte later, past the line break.
        assert_eq!(row(2), (8, 11, false, px(35.), px(40.)));

        // Where the line wrapped the caret is on the row below; at a line's end it stays on it.
        assert_eq!(
            [3, 4, 7, 8, 11].map(|offset| laid.row(offset)),
            [0, 1, 1, 2, 2]
        );
    }

    #[test]
    fn the_caret_steps_over_whole_characters_and_words() {
        // The flag is two code points and eight bytes, and one step of the caret.
        let text = "hi 🇵🇰 there, you";

        assert_eq!(next_grapheme(text, 3), 11);
        assert_eq!(previous_grapheme(text, 11), 3);
        assert_eq!(previous_grapheme(text, 0), 0);
        assert_eq!(next_grapheme(text, text.len()), text.len());

        // From inside "there": back to its start, on to its end, then past the comma to "you".
        assert_eq!(previous_word(text, 14), 12);
        assert_eq!(next_word(text, 14), 17);
        assert_eq!(next_word(text, 17), text.len());
        assert_eq!(previous_word(text, 12), 0);
    }

    #[test]
    fn utf16_offsets_convert_both_ways() {
        // é is two bytes and one unit; the emoji is four bytes and two units.
        let text = "é😀a";

        for (bytes, units) in [(0, 0), (2, 1), (6, 3), (7, 4)] {
            assert_eq!(to_utf16(text, bytes), units);
            assert_eq!(from_utf16(text, units), bytes);
        }

        assert_eq!(from_utf16(text, 99), text.len());
    }
}
