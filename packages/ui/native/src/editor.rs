//! A code editor: the field of `input.rs`, with what gpui-base has for code around it. It asks
//! for the colours of the text while it draws, when JavaScript cannot run, so these are ranges
//! the app has made beforehand. They move along with what is typed until it makes new ones.

use std::{
    cell::{Cell, OnceCell, RefCell},
    ops::Range,
    rc::Rc,
};

use gpui_base::input::{
    self, EditorState, FoldRange, HighlightStyleResolver, InputEdit, InputHighlighter,
    InputHitArea, OverviewRulerDecoration, OverviewRulerDecorationCollection, Rope, RopeExt,
    TabSize, TextDecoration, TextDecorationCollection,
};
use react_gpui::{
    Json, Node, Reply,
    gpui::{
        AnyElement, App, AppContext, Context, Entity, Focusable, FontStyle, FontWeight,
        HighlightStyle, HitboxBehavior, Hsla, InteractiveElement, IntoElement, MouseMoveEvent,
        ParentElement, Pixels, Rgba, SharedString, Styled, UnderlineStyle, Window, canvas, div, px,
        transparent_black,
    },
    json,
};

use crate::{
    input::{field, frame},
    layer,
};

/// Where the keys of an editor are bound: gpui-base's own context, inside this one.
pub const CODE: &str = "UiEditor > Input";

/// Where Tab is let go of, which is so after Escape.
pub const LEAVES: &str = "UiEditorLeft > Input";

/// What a promise fails with.
const GONE: &str = "the editor is not there any more";

/// What gpui-base leaves between the numbers of the lines and the text, and without numbers too.
const GAP: Pixels = px(6.);

/// What a ref's methods asked for: which, with what, and where the answer goes.
type Asked = Vec<(String, Json, Reply)>;

/// What an editor keeps from frame to frame, beside its field.
#[derive(Default)]
struct Editing {
    /// What its props last said, for what is not to be set to what it is.
    told: Cell<Option<Told>>,
    /// Whether Escape was pressed since the caret last moved, and Tab goes on to what is next.
    leaves: Cell<bool>,
    highlights: Marks<TextDecorationCollection>,
    /// How each is drawn, and where each is: a drawn one that is emptied is forgotten, and the
    /// others would move up.
    diagnostics: Marks<(TextDecorationCollection, OverviewRulerDecorationCollection)>,
    /// The diagnostic under the mouse.
    under: Cell<Option<usize>>,
    /// What was selected in the last frame.
    selected: RefCell<Json>,
}

/// Ranges of the text, in gpui-base.
struct Marks<T> {
    drawn: OnceCell<T>,
    /// Which of the app's these are, and the text it made them of.
    of: RefCell<(u64, Rope)>,
    /// How many times the text had been given when they were last put in.
    given: Cell<usize>,
}

impl<T> Default for Marks<T> {
    fn default() -> Self {
        Self {
            drawn: OnceCell::new(),
            of: RefCell::default(),
            given: Cell::default(),
        }
    }
}

impl Editing {
    /// Takes the colours and the lines away, until the app has made new ones.
    fn clear(&self, cx: &mut App) {
        if let Some(highlights) = self.highlights.drawn.get() {
            highlights.clear(cx);
        }
        if let Some((drawn, placed)) = self.diagnostics.drawn.get() {
            drawn.clear(cx);
            placed.clear(cx);
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Told {
    numbers: bool,
    wraps: bool,
    folds: bool,
    tab: usize,
    hard: bool,
}

pub fn editor(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let editing: Rc<Editing> = node.keep(cx, |_| Rc::default());
    let field = field(
        node,
        |window, cx| {
            EditorState::new(window, cx)
                .line_number(false)
                .folding(false)
                .indent_guides(false)
                // It would keep Command+F to itself, for a search that nothing draws.
                .searchable(false)
        },
        window,
        cx,
    );
    let state = field.state.clone();
    let told = Told {
        numbers: node.flag("lineNumbers", cx),
        wraps: node.flag("softWrap", cx),
        folds: node.flag("folding", cx),
        tab: node.prop("tabSize", cx).as_u64().unwrap_or(2).max(1) as usize,
        hard: node.flag("hardTabs", cx),
    };

    // Each of these asks for another frame.
    if editing.told.replace(Some(told)) != Some(told) {
        state.update(cx, |state, cx| {
            // As in a field of many lines.
            state.set_scroll_bounce(false, cx);
            state.set_scroll_beyond_last_line(Some(0), window, cx);
            state.set_line_number(told.numbers, window, cx);
            state.set_soft_wrap(told.wraps, window, cx);
            state.set_tab_size(
                TabSize {
                    tab_size: told.tab,
                    hard_tabs: told.hard,
                },
                cx,
            );

            // Set anew, it looks for the blocks of the text there is, with a tab as wide as now.
            if told.folds {
                state.set_highlighter_factory(
                    Rc::new(
                        move |_| Some(Box::new(Indents(told.tab)) as Box<dyn InputHighlighter>),
                    ),
                    cx,
                );
            }

            state.set_folding(told.folds, window, cx);
        });
        window.request_animation_frame();
    }

    let selected = selection(state.read(cx));
    let was = editing.selected.replace(selected.clone());

    // Each frame, and not when gpui-base says so: during one, the caret is put back after an edit
    // that the app refused, and is somewhere else in a text that the app gave.
    if was != selected && !was.is_null() {
        // A caret that moved puts an end to what Escape began.
        editing.leaves.set(false);
        node.send("selectionChange", json!({ "value": selected }), cx);
    }

    let ranges = node.children(cx);

    highlight(&editing, ranges.first(), &state, field.given.get(), cx);
    diagnose(node, &editing, ranges.get(1), &state, field.given.get(), cx);

    let start = state.read(cx).text_origin_offset().unwrap_or_default();
    let out = if told.numbers || told.folds {
        px(0.)
    } else {
        GAP
    };

    field.out.set(out);
    field.inset.set((start - out).max(px(0.)));

    // That is where the text was in the last frame, and the placeholder is to be beside it in this
    // one, as after another size of the font.
    if state.read(cx).value().is_empty() {
        let state = state.clone();

        window.defer(cx, move |window, cx| {
            let is = state.read(cx).text_origin_offset();

            // There is none while it is hidden, and no frame would change that.
            if is.is_some_and(|is| is != start) {
                window.refresh();
            }
        });
    }

    // Elsewhere and back, Tab is the editor's again.
    if !state.focus_handle(cx).is_focused(window) {
        editing.leaves.set(false);
    }

    let asked = asked(node, cx).update(cx, |asked, _| std::mem::take(asked));

    if !asked.is_empty() {
        let (editing, state) = (editing.clone(), state.clone());

        // Once this frame is laid out: gpui-base scrolls by the last there was.
        window.defer(cx, move |window, cx| {
            for (method, payload, reply) in asked {
                let answer =
                    state.update(cx, |state, cx| act(&method, &payload, state, window, cx));

                // All of the text is another one then, and every range in it would be all of it.
                if method == "replaceAll" && answer.as_ref().is_ok_and(|count| *count != 0) {
                    editing.clear(cx);
                }

                reply.send(cx, answer);
            }
        });
    }

    let rows = node.prop("rows", cx).as_u64().unwrap_or(10).max(1) as usize;
    let frame = frame(node, &field, Some(rows), window, cx).flex_col();

    if node.flag("disabled", cx) {
        return node.view(frame, window, cx);
    }

    let frame = frame
        .key_context(if editing.leaves.get() {
            "UiEditor UiEditorLeft"
        } else {
            "UiEditor"
        })
        // gpui-base has had it, for the carets there are more of than one.
        .on_action({
            let editing = editing.clone();

            move |_: &input::Escape, window, cx| {
                // The first one is for Tab to leave by, and not to close the popup it is in too.
                if editing.leaves.replace(true)
                    || node.flag("readOnly", cx)
                    || !layer::around(node, window, cx)
                {
                    cx.propagate();
                }
                window.refresh();
            }
        });
    let frame = match editing.diagnostics.drawn.get() {
        Some(_) => frame.child(under(node, editing.clone(), state)),
        None => frame,
    };

    node.view(frame, window, cx)
}

/// What an editor draws nothing for: the ranges it is given, which are a node of their own so
/// that they are not sent again with each change of the text.
pub fn ranges(_: Node, _: &mut Window, _: &mut App) -> AnyElement {
    div().into_any_element()
}

/// What waits for the next frame. If the editor goes before that, those who asked are told so.
fn asked(node: Node, cx: &mut App) -> Entity<Asked> {
    node.keep(cx, |cx| {
        let asked = cx.new(|_| Asked::new());

        cx.observe_release(&asked, |asked, cx| {
            for (_, _, reply) in asked.drain(..) {
                reply.send(cx, Err(GONE.to_owned()));
            }
        })
        .detach();
        asked
    })
}

/// What is selected, as JavaScript counts it, and where the caret is, from 1.
fn selection(state: &EditorState) -> Json {
    let text = state.text();
    let at = |offset| text.offset_to_offset_utf16(offset);
    let (range, caret) = (state.selected_range(), state.cursor());
    let row = text.offset_to_point(caret).row;

    json!({
        "start": at(range.start),
        "end": at(range.end),
        "line": row + 1,
        "column": at(caret) - at(text.line_start_offset(row)) + 1,
    })
}

impl<T> Marks<T> {
    /// What to put in now, if anything is: ranges that are new, or the last ones again where the
    /// text they are of was put back, as after an edit that the app refused. Another text that
    /// was put in has none, as nothing says where they would be in it.
    fn due(
        &self,
        ranges: Option<&Node>,
        state: &EditorState,
        given: usize,
        cx: &App,
    ) -> Option<Vec<Json>> {
        let ranges = ranges?;
        let made = ranges.prop("made", cx).as_u64()?;
        let mut of = self.of.borrow_mut();
        let moved = self.given.replace(given) != given;

        if of.0 == made && !moved {
            return None;
        }
        if of.0 == made && of.1 != *state.text() {
            return Some(Vec::new());
        }

        *of = (made, state.text().clone());

        match ranges.prop("ranges", cx) {
            Json::Array(ranges) => Some(ranges),
            _ => Some(Vec::new()),
        }
    }
}

/// Where a range of the app's is in the text, which JavaScript counts in UTF-16.
fn range(range: &Json, text: &Rope, plain: bool) -> Option<Range<usize>> {
    let at = |name: &str| {
        let at = range[name].as_u64()? as usize;

        Some(if plain {
            at
        } else {
            text.offset_utf16_to_offset(at)
        })
    };

    Some(at("start")?..at("end")?.min(text.len()))
}

fn color(range: &Json, name: &str) -> Option<Hsla> {
    Some(Rgba::try_from(range[name].as_str()?).ok()?.into())
}

/// Whether a text is as long in UTF-16 as in UTF-8, and a place in it is the same in both.
fn plain(text: &Rope) -> bool {
    text.len_utf16() == text.len()
}

fn highlight(
    editing: &Editing,
    ranges: Option<&Node>,
    state: &Entity<EditorState>,
    given: usize,
    cx: &mut App,
) {
    let marks = &editing.highlights;
    let Some(due) = marks.due(ranges, state.read(cx), given, cx) else {
        return;
    };
    let text = state.read(cx).text().clone();
    let plain = plain(&text);
    let made = due
        .iter()
        .filter_map(|it| {
            let style = HighlightStyle {
                color: color(it, "color"),
                background_color: color(it, "background"),
                font_weight: it["fontWeight"]
                    .as_f64()
                    .map(|weight| FontWeight(weight as f32)),
                font_style: match it["fontStyle"].as_str() {
                    Some("italic") => Some(FontStyle::Italic),
                    Some("oblique") => Some(FontStyle::Oblique),
                    Some("normal") => Some(FontStyle::Normal),
                    _ => None,
                },
                ..HighlightStyle::default()
            };

            Some(TextDecoration::new(range(it, &text, plain)?, style))
        })
        .collect();

    marks
        .drawn
        .get_or_init(|| {
            state.update(cx, |state, cx| {
                state.create_decorations_collection(Vec::new(), cx)
            })
        })
        .set(made, cx);
}

fn diagnose(
    node: Node,
    editing: &Editing,
    ranges: Option<&Node>,
    state: &Entity<EditorState>,
    given: usize,
    cx: &mut App,
) {
    let marks = &editing.diagnostics;
    let Some(due) = marks.due(ranges, state.read(cx), given, cx) else {
        return;
    };

    if due.is_empty() && marks.drawn.get().is_none() {
        return;
    }

    let text = state.read(cx).text().clone();
    let plain = plain(&text);
    let place = |it: &Json| range(it, &text, plain).unwrap_or_default();
    let lines = due.iter().map(|it| {
        let line = UnderlineStyle {
            color: color(it, "color"),
            thickness: px(1.),
            wavy: true,
        };

        TextDecoration::new(
            place(it),
            HighlightStyle {
                underline: Some(line),
                ..HighlightStyle::default()
            },
        )
    });
    // This is drawn beside the text too, and nobody asked for that.
    let places = due
        .iter()
        .map(|it| OverviewRulerDecoration::new(place(it)).with_color(transparent_black()));
    let (drawn, placed) = marks.drawn.get_or_init(|| {
        state.update(cx, |state, cx| {
            (
                state.create_decorations_collection(Vec::new(), cx),
                state.create_overview_ruler_decorations_collection(Vec::new(), cx),
            )
        })
    });

    drawn.set(lines.collect(), cx);
    placed.set(places.collect(), cx);

    // It may not be there any more. The mouse finds it again.
    if editing.under.take().is_some() {
        node.send("diagnosticHover", json!({ "value": null }), cx);
    }
}

/// Tells of the diagnostic the mouse comes to, and of its going.
fn under(node: Node, editing: Rc<Editing>, state: Entity<EditorState>) -> impl IntoElement {
    canvas(
        |bounds, window, _| window.insert_hitbox(bounds, HitboxBehavior::Normal),
        move |_, hitbox, window, _| {
            window.on_mouse_event(move |event: &MouseMoveEvent, phase, window, cx| {
                if !phase.bubble() {
                    return;
                }

                let hit = state.read(cx).hit_test(event.position);
                let is = match hit.map(|hit| hit.area) {
                    Some(InputHitArea::Text { offset, .. }) if hitbox.is_hovered(window) => {
                        editing.diagnostics.drawn.get().and_then(|(_, placed)| {
                            placed
                                .get_ranges(cx)
                                .iter()
                                .rposition(|range| range.contains(&offset))
                        })
                    }
                    _ => None,
                };

                if editing.under.replace(is) != is {
                    node.send("diagnosticHover", json!({ "value": is }), cx);
                }
            });
        },
    )
    .absolute()
    .inset_0()
}

/// Where a block can be folded, by how far in each line is, which needs no parser: a line starts
/// one if those after it are further in. gpui-base asks this of what has the colours, too.
struct Indents(usize);

impl Indents {
    /// How far in the line is, unless it is empty.
    fn depth(&self, line: impl Iterator<Item = char>) -> Option<usize> {
        let mut depth = 0;

        for letter in line {
            match letter {
                '\t' => depth += self.0 - depth % self.0,
                ' ' => depth += 1,
                '\r' | '\n' => return None,
                _ => return Some(depth),
            }
        }

        None
    }
}

impl InputHighlighter for Indents {
    fn language(&self) -> SharedString {
        SharedString::default()
    }

    fn update(
        &mut self,
        _: Option<InputEdit>,
        _: &Rope,
        _: bool,
        _: &mut Window,
        _: &mut Context<EditorState>,
    ) {
    }

    fn styles(
        &self,
        range: &Range<usize>,
        _: &dyn HighlightStyleResolver,
    ) -> Vec<(Range<usize>, HighlightStyle)> {
        vec![(range.clone(), HighlightStyle::default())]
    }

    fn fold_ranges(&self, text: &Rope) -> Vec<FoldRange> {
        let mut folds = Vec::new();
        // The lines that are open: where each is, and how far in.
        let mut open: Vec<(usize, usize)> = Vec::new();
        let mut last = 0;

        for (row, line) in text.iter_lines().enumerate() {
            let Some(depth) = self.depth(line.chars()) else {
                continue;
            };

            while let Some((start, _)) = open.pop_if(|(_, open)| *open >= depth) {
                // The last line of one stays, as the one with its bracket does.
                if last > start {
                    folds.push(FoldRange::new(start, last + 1));
                }
            }

            open.push((row, depth));
            last = row;
        }

        folds.extend(
            open.iter()
                .filter(|(start, _)| last > *start)
                .map(|(start, _)| FoldRange::new(*start, last + 1)),
        );
        folds
    }
}

/// What a ref asks for. It is done after the next frame, which has what was given with it.
pub fn call(method: &str, payload: Json, reply: Reply, cx: &mut App) {
    let Some(node) = Node::find(&payload["id"], cx) else {
        return reply.send(cx, Err(GONE.to_owned()));
    };

    asked(node, cx).update(cx, |asked, _| {
        asked.push((method.to_owned(), payload, reply))
    });

    if let Some(window) = node.window(cx) {
        let _ = window.update(cx, |_, window, _| window.refresh());
    }
}

fn act(
    method: &str,
    payload: &Json,
    state: &mut EditorState,
    window: &mut Window,
    cx: &mut Context<EditorState>,
) -> Result<Json, String> {
    let number = |name: &str| payload[name].as_u64().map(|number| number as usize);
    let words = payload["text"].as_str().unwrap_or_default();
    let mut select = |state: &mut EditorState, from: usize, to: usize| {
        let caret = state.text().offset_to_position(to);

        state.unfold_at(caret, cx);
        state.set_selected_range_with_direction(from.min(to)..from.max(to), to < from, cx);
    };

    match method {
        "selection" => {}
        "select" => {
            let at = |name| Some(state.text().offset_utf16_to_offset(number(name)?));
            let start = at("start").unwrap_or_default();
            let end = at("end").unwrap_or(start);

            select(state, start, end);
        }
        "goToLine" => {
            let text = state.text();
            let last = text.lines_len().max(1);
            let row = number("line").unwrap_or(1).clamp(1, last) - 1;
            let start = text.line_start_offset(row);
            let column = number("column").unwrap_or(1).max(1) - 1;
            let at = text.offset_to_offset_utf16(start) + column;
            let at = text
                .offset_utf16_to_offset(at)
                .min(text.line_end_offset(row));

            select(state, at, at);
        }
        "search" => {
            state.set_search_query(words, payload["matchCase"] != true, cx);
            state.set_search_whole_word(payload["wholeWord"] == true, cx);

            if words.is_empty() {
                state.close_search(cx);
            }

            let found = &state.search_session().matcher;
            let current = found
                .current()
                .map(|index| found.matched_ranges()[index].clone());

            // The first from the top of what is in view may be further down.
            if current.is_some_and(|range| state.range_to_bounds(&range).is_none()) {
                state.next_search_match(cx);
                step(state, false, cx);
            }

            return Ok(matches(state));
        }
        "next" | "previous" => {
            step(state, method == "next", cx);

            return Ok(matches(state));
        }
        "replace" => {
            state.replace_current_search_match(words, window, cx);

            return Ok(matches(state));
        }
        "replaceAll" => return Ok(json!(state.replace_all_search_matches(words, window, cx))),
        _ => return Err(format!("an editor has no {method}")),
    }

    Ok(selection(state))
}

/// Goes to the match after the current one, or before it, and opens the block it is folded away in.
fn step(state: &mut EditorState, next: bool, cx: &mut Context<EditorState>) {
    let go = |state: &mut EditorState, next: bool, cx: &mut Context<EditorState>| {
        if next {
            state.next_search_match(cx)
        } else {
            state.previous_search_match(cx)
        }
    };

    if let Some(range) = go(state, next, cx) {
        let place = state.text().offset_to_position(range.start);

        // It has scrolled to where the match was then.
        if state.unfold_at(place, cx) {
            go(state, !next, cx);
            go(state, next, cx);
        }
    }
}

/// How many places have what is searched for, and which of them is the current one, from 1.
fn matches(state: &EditorState) -> Json {
    let found = &state.search_session().matcher;
    let at = |offset| state.text().offset_to_offset_utf16(offset);

    match found.current() {
        Some(index) => {
            let range = found.matched_ranges()[index].clone();

            json!({
                "count": found.len(),
                "current": index + 1,
                "start": at(range.start),
                "end": at(range.end),
            })
        }
        None => json!({ "count": 0, "current": 0 }),
    }
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        gpui::{ClipboardItem, MouseButton, ScrollDelta, ScrollEvent, point},
        harness::{Harness, WINDOW, at, spoken},
    };

    use super::*;
    use crate::{
        common::tests as common,
        input::tests::{keys, node, window},
        layer::tests::{self as layers, answers, dialog, triggers, turn},
    };

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);
    const BLUE: Option<[u8; 3]> = Some([0, 0, 255]);

    /// How wide a letter is, and how tall a line.
    const LETTER: f32 = 6.02;
    const LINE: f32 = 20.;

    /// A red box at the corner of the window, 200 wide and 5 lines tall, that hears it all.
    fn props(more: Json) -> Json {
        let mut props = json!({
            "events": ["change", "focus", "blur", "selectionChange", "diagnosticHover", "keyDown"],
            "style": [{ "d": {
                "size": { "width": "200px", "height": "100px" },
                "background": "#ff0000",
                "text": { "font_family": "Menlo", "font_size": "10px", "line_height": "20px" },
            } }],
        });

        props
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        props
    }

    /// What was heard, in short: `change "ab"`.
    fn told(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .filter(|event| !matches!(event["type"].as_str(), Some("keyDown" | "focus")))
            .map(|event| {
                let kind = event["type"].as_str().unwrap();

                match &event["sent"]["value"] {
                    Json::Object(is) => format!(
                        "{kind} {}-{} {}:{}",
                        is["start"], is["end"], is["line"], is["column"]
                    ),
                    Json::Null if kind == "blur" => kind.to_owned(),
                    value => format!("{kind} {value}"),
                }
            })
            .collect()
    }

    /// The changes alone.
    fn changes(window: &mut Harness) -> Vec<String> {
        told(window)
            .into_iter()
            .filter_map(|event| Some(event.strip_prefix("change ")?.to_owned()))
            .collect()
    }

    fn editor(more: Json) -> Harness {
        window("ui.editor", &props(more), "")
    }

    /// Gives it ranges, as the two nodes in it that have them.
    fn give(window: &mut Harness, made: u64, highlights: Json, diagnostics: Json) {
        let mut commands = Vec::new();

        for (id, ranges) in [(3, highlights), (4, diagnostics)] {
            if made == 1 {
                commands.push(json!(["create", id, "ui.editor-ranges"]));
                commands.push(json!(["append", 2, id]));
            }

            commands.push(json!(["props", id, { "made": made, "ranges": ranges }]));
        }

        window.commit(Json::Array(commands));
        window.draw();
    }

    /// Does what a method of the ref does, and gives what its promise resolves to.
    fn ask(window: &mut Harness, method: &str, mut payload: Json) -> Json {
        window.run(
            "globalThis.answers ??= (() => {
                 const [hears, answers] = [__dispatch, []];
                 __dispatch = (kind, payload) =>
                     kind === 'native' ? answers.push(JSON.parse(payload)) : hears(kind, payload);
                 return answers;
             })(); ''",
        );
        payload["id"] = json!(2);
        window.call(
            "native",
            json!({
                "id": 1,
                "method": format!("editor.{method}"),
                "module": "ui",
                "payload": payload,
            }),
        );
        window.draw();

        let answers: Json = window
            .run("JSON.stringify(answers.splice(0))")
            .parse()
            .unwrap();

        assert_eq!(answers.as_array().unwrap().len(), 1, "{answers}");
        answers[0]["value"].clone()
    }

    /// The colour behind a letter, of a line and a column from 0, under it and beside its middle.
    fn behind(window: &mut Harness, line: usize, column: usize) -> Option<[u8; 3]> {
        window.color(
            LETTER * column as f32 + 0.75,
            LINE * line as f32 + LINE - 2.,
        )
    }

    #[test]
    fn an_edit_the_app_does_not_store_is_undone_and_its_colors_are_as_they_were() {
        let given = props(json!({ "value": "ab cd" }));
        let mut window = window(
            "ui.editor",
            &given,
            "value = value.includes('x') ? 'ab cd' : value",
        );

        give(
            &mut window,
            1,
            json!([{ "start": 3, "end": 5, "background": "#0000ff" }]),
            Json::Null,
        );
        window.press(2., 10., MouseButton::Left);
        told(&mut window);
        window.key("x");
        // And not of a caret that went on, as it is back too.
        assert_eq!(told(&mut window), ["change \"xab cd\""]);
        assert_eq!(behind(&mut window, 0, 1), RED);
        assert_eq!(behind(&mut window, 0, 3), BLUE);
        assert_eq!(behind(&mut window, 0, 4), BLUE);
        window.key("y");
        assert_eq!(changes(&mut window), ["\"yab cd\""]);
    }

    #[test]
    fn colors_move_along_with_what_is_typed_until_there_are_new_ones() {
        let mut window = editor(json!({ "defaultValue": "ab cd" }));
        let blue = json!([{ "start": 3, "end": 5, "background": "#0000ff" }]);

        give(&mut window, 1, blue.clone(), Json::Null);
        assert_eq!(behind(&mut window, 0, 2), RED);
        assert_eq!(behind(&mut window, 0, 3), BLUE);

        window.press(1., 10., MouseButton::Left);
        keys(&mut window, &["x", "enter"]);
        assert_eq!(behind(&mut window, 0, 0), RED);
        assert_eq!(behind(&mut window, 1, 2), RED);
        assert_eq!(behind(&mut window, 1, 3), BLUE);
        assert_eq!(behind(&mut window, 1, 4), BLUE);

        // The same ones again, of the text as it is now.
        give(&mut window, 2, blue, Json::Null);
        assert_eq!(behind(&mut window, 1, 1), BLUE);
        assert_eq!(behind(&mut window, 1, 3), RED);

        give(&mut window, 3, Json::Null, Json::Null);
        assert_eq!(behind(&mut window, 1, 1), RED);
    }

    #[test]
    fn what_is_pasted_over_a_color_does_not_have_it_and_is_undone_as_one() {
        let mut window = editor(json!({ "defaultValue": "ab cd efg" }));

        give(
            &mut window,
            1,
            json!([
                { "start": 0, "end": 2, "background": "#00ff00" },
                { "start": 3, "end": 5, "background": "#0000ff" },
                { "start": 6, "end": 9, "background": "#00ff00" },
            ]),
            Json::Null,
        );
        window.key("tab");
        window.update(|_, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string("1 2 3 4 5".to_owned()));
        });
        ask(&mut window, "select", json!({ "start": 1, "end": 7 }));
        keys(&mut window, &["cmd-v"]);
        assert_eq!(behind(&mut window, 0, 0), GREEN);
        assert_eq!(behind(&mut window, 0, 1), RED);
        assert_eq!(behind(&mut window, 0, 9), RED);
        assert_eq!(behind(&mut window, 0, 11), GREEN);
        keys(&mut window, &["cmd-z"]);
        assert_eq!(changes(&mut window), ["\"a1 2 3 4 5fg\"", "\"ab cd efg\""]);
        assert_eq!(
            ask(&mut window, "selection", json!({})),
            json!({ "start": 1, "end": 7, "line": 1, "column": 8 })
        );
    }

    #[test]
    fn a_caret_that_another_text_puts_elsewhere_is_told_of() {
        let given = |value: &str| props(json!({ "value": value }));
        let mut window = window("ui.editor", &given("ש a"), "");

        ask(&mut window, "goToLine", json!({ "line": 1, "column": 4 }));
        told(&mut window);

        // It is at the end, as many bytes from the start as it was and one letter more.
        window.commit(json!([["props", 2, given("xy a")]]));
        window.draw();
        assert_eq!(told(&mut window), ["selectionChange 4-4 1:5"]);
    }

    #[test]
    fn a_placeholder_stays_beside_the_numbers_when_the_font_grows() {
        let given = |size: &str| {
            let mut given = props(json!({ "lineNumbers": true, "placeholder": "mm" }));

            given["style"][0]["d"]["text"]["font_size"] = json!(size);
            given
        };
        // The placeholder, and nothing of the numbers.
        let drawn = |window: &mut Harness| -> Vec<_> {
            (30..90).map(|x| window.color(x as f32, 11.)).collect()
        };
        let mut window = window("ui.editor", &given("10px"), "");

        window.commit(json!([["props", 2, given("16px")]]));

        let is = drawn(&mut window);

        window.draw();
        assert_eq!(is, drawn(&mut window));

        let mut hidden = given("10px");

        hidden["style"][0]["d"]["display"] = json!("None");

        // Its text is nowhere, and it does not ask for frames until it is: this would not end.
        super::tests::window("ui.editor", &hidden, "").draw();
    }

    #[test]
    fn a_text_the_app_puts_in_has_no_colors_until_there_are_some_for_it() {
        let mut window = editor(json!({ "value": "ab cd" }));

        give(
            &mut window,
            1,
            json!([{ "start": 0, "end": 2, "background": "#0000ff" }]),
            Json::Null,
        );
        window.press(1., 10., MouseButton::Left);
        window.commit(json!([["props", 2, props(json!({ "value": "ef gh" }))]]));
        window.draw();
        assert_eq!(behind(&mut window, 0, 1), RED);
        assert_eq!(behind(&mut window, 0, 4), RED);
    }

    #[test]
    fn places_are_counted_as_javascript_counts_them() {
        // Each of the first is one letter there or two, and more bytes than that here.
        let text = "שלום 😀\tx\r\ny";
        let mut window = editor(json!({ "defaultValue": text }));

        for (column, letter) in text.encode_utf16().enumerate() {
            if char::from_u32(letter.into()) == Some('y') {
                give(
                    &mut window,
                    1,
                    json!([
                        { "start": column, "end": column + 1, "background": "#0000ff" },
                        // These are nowhere, and in the middle of a letter.
                        { "start": 90, "end": 99, "background": "#00ff00" },
                        { "start": 9, "end": 2, "background": "#00ff00" },
                        { "start": -1, "end": 2, "background": "#00ff00" },
                        { "background": "#00ff00" },
                    ]),
                    Json::Null,
                );
            }
        }

        assert_eq!(behind(&mut window, 1, 0), BLUE);

        window.key("tab");
        told(&mut window);

        let is = ask(&mut window, "goToLine", json!({ "line": 2, "column": 2 }));

        assert_eq!(
            is,
            json!({ "start": 12, "end": 12, "line": 2, "column": 2 })
        );
        assert_eq!(told(&mut window), ["selectionChange 12-12 2:2"]);

        let is = ask(&mut window, "select", json!({ "start": 5, "end": 7 }));

        assert_eq!(is, json!({ "start": 5, "end": 7, "line": 1, "column": 8 }));
        window.key("z");
        assert_eq!(changes(&mut window), ["\"שלום z\\tx\\r\\ny\""]);
    }

    #[test]
    fn tab_indents_until_escape_lets_it_go() {
        let mut window = editor(json!({ "defaultValue": "ab", "tabSize": 4 }));

        window.commit(json!([
            ["create", 5, "ui.input"],
            ["props", 5, { "events": ["focus"] }],
            ["append", WINDOW, 5],
        ]));

        let focused = |window: &mut Harness| -> Vec<Json> {
            window
                .heard()
                .iter()
                .filter(|event| event["type"] == "focus")
                .map(|event| event["id"].clone())
                .collect()
        };

        window.key("tab");
        window.key("tab");
        window.key("shift-tab");
        assert_eq!(changes(&mut window), ["\"    ab\"", "\"ab\""]);

        // Of what is selected, whole lines move.
        ask(&mut window, "select", json!({ "start": 1, "end": 2 }));
        window.key("tab");
        window.key("shift-tab");
        assert_eq!(changes(&mut window), ["\"    ab\"", "\"ab\""]);
        ask(&mut window, "goToLine", json!({ "line": 1 }));

        // Something else after it, and Tab is the editor's again.
        keys(&mut window, &["escape", "right", "tab"]);
        assert_eq!(changes(&mut window), ["\"a    b\""]);
        assert_eq!(focused(&mut window), [] as [Json; 0]);

        keys(&mut window, &["escape", "tab"]);
        assert_eq!(focused(&mut window), [json!(5)]);
        window.key("shift-tab");
        assert_eq!(focused(&mut window), [json!(2)]);
        window.key("tab");
        assert_eq!(changes(&mut window).len(), 1);
        keys(&mut window, &["escape", "shift-tab"]);
        assert_eq!(focused(&mut window), [json!(5)]);

        // Of many carets Escape first leaves one.
        window.key("tab");
        window.key("tab");
        told(&mut window);

        let above = if cfg!(target_os = "macos") {
            "cmd-alt-up"
        } else if cfg!(windows) {
            "ctrl-alt-up"
        } else {
            "shift-alt-up"
        };

        keys(&mut window, &["enter", above, "escape", "tab"]);
        assert_eq!(changes(&mut window).len(), 2);
        assert_eq!(focused(&mut window), [] as [Json; 0]);

        // One that takes no edit has no use for it.
        window.commit(json!([["props", 2, props(json!({ "readOnly": true }))]]));
        window.key("tab");
        assert_eq!(focused(&mut window), [json!(5)]);
    }

    #[test]
    fn a_tab_is_written_as_the_app_has_it() {
        let mut window = editor(json!({ "hardTabs": true }));

        keys(&mut window, &["tab", "tab", "a", "enter"]);
        assert_eq!(
            changes(&mut window),
            ["\"\\t\"", "\"\\ta\"", "\"\\ta\\n\\t\""]
        );
    }

    #[test]
    fn what_opens_closes_itself_and_a_line_starts_as_far_in_as_it_should() {
        let mut window = editor(json!({}));

        keys(&mut window, &["tab", "{", "enter", "'", "a"]);
        assert_eq!(
            changes(&mut window),
            [
                "\"{}\"",
                "\"{\\n  \\n}\"",
                "\"{\\n  ''\\n}\"",
                "\"{\\n  'a'\\n}\""
            ]
        );
    }

    #[test]
    fn escape_and_command_f_go_to_what_the_editor_is_in() {
        let mut window = editor(json!({ "defaultValue": "ab" }));
        let mac = cfg!(target_os = "macos");
        let unused = if mac {
            ["cmd-f", "cmd-shift-f", "cmd-."]
        } else {
            ["ctrl-f", "ctrl-h", "ctrl-."]
        };

        window.key("tab");
        window.heard();
        window.key("escape");

        for key in unused {
            window.key(key);
        }

        let keys: Vec<_> = window
            .heard()
            .iter()
            .map(|event| event["key"].clone())
            .collect();

        assert_eq!(keys, ["escape", "f", if mac { "f" } else { "h" }, "."]);
    }

    #[test]
    fn a_diagnostic_is_told_of_as_the_mouse_comes_to_it_and_goes() {
        let mut window = editor(json!({ "defaultValue": "ab cd ef" }));

        give(
            &mut window,
            1,
            Json::Null,
            json!([
                { "start": 0, "end": 2, "color": "#0000ff" },
                { "start": 3, "end": 5, "color": "#0000ff" },
            ]),
        );
        window.press(1., 10., MouseButton::Left);
        // The first is there no more, and the other is still the second.
        keys(&mut window, &["delete", "delete"]);
        told(&mut window);
        window.hover(LETTER * 1.5, 10.);
        assert_eq!(told(&mut window), ["diagnosticHover 1"]);
        window.hover(LETTER * 2.5, 10.);
        assert_eq!(told(&mut window), [] as [&str; 0]);
        window.hover(LETTER * 5.5, 10.);
        assert_eq!(told(&mut window), ["diagnosticHover null"]);
        window.hover(LETTER * 1.5, 10.);
        window.hover(LETTER * 1.5, 150.);
        assert_eq!(
            told(&mut window),
            ["diagnosticHover 1", "diagnosticHover null"]
        );
    }

    #[test]
    fn what_a_search_finds_is_counted_gone_to_and_replaced() {
        let lines: Vec<_> = (0..40).map(|line| format!("  a{line} Ab")).collect();
        let mut window = editor(json!({ "defaultValue": lines.join("\n"), "folding": true }));
        let count = |found: &Json| (found["count"].clone(), found["current"].clone());

        let found = ask(&mut window, "search", json!({ "text": "ab" }));

        assert_eq!(count(&found), (json!(40), json!(1)));
        assert_eq!(found["start"], 5);

        let query = json!({ "text": "ab", "matchCase": true });

        assert_eq!(
            ask(&mut window, "search", query),
            json!({ "count": 0, "current": 0 })
        );

        // One that is out of sight is scrolled to.
        let found = ask(
            &mut window,
            "search",
            json!({ "text": "a30", "wholeWord": true }),
        );

        assert_eq!(count(&found), (json!(1), json!(1)));

        let place = ask(&mut window, "select", json!({ "start": found["start"] }));

        assert_eq!(place["line"], 31);

        ask(&mut window, "search", json!({ "text": "Ab" }));

        let found = ask(&mut window, "previous", json!({}));
        let found = (found, ask(&mut window, "next", json!({})));

        assert_eq!(count(&found.1).0, 40);
        assert_ne!(count(&found.0).1, count(&found.1).1);

        window.key("tab");
        told(&mut window);

        let found = ask(&mut window, "replace", json!({ "text": "c" }));

        assert_eq!(count(&found).0, 39);
        assert_eq!(changes(&mut window).len(), 1);
        assert_eq!(ask(&mut window, "replaceAll", json!({ "text": "c" })), 39);

        let changed = changes(&mut window);

        assert_eq!(changed.len(), 1);
        assert!(!changed[0].contains("Ab"), "{changed:?}");

        // It goes on as the text changes.
        keys(&mut window, &["A", "b"]);
        assert_eq!(ask(&mut window, "next", json!({}))["count"], 1);
    }

    #[test]
    fn a_text_that_is_not_to_be_edited_is_searched_but_not_replaced() {
        let mut window = editor(json!({ "defaultValue": "ab ab", "readOnly": true }));
        let found = ask(&mut window, "search", json!({ "text": "ab" }));

        assert_eq!(found["count"], 2);
        assert_eq!(
            ask(&mut window, "replace", json!({ "text": "c" }))["count"],
            2
        );
        assert_eq!(ask(&mut window, "replaceAll", json!({ "text": "c" })), 0);
        assert_eq!(changes(&mut window), [] as [&str; 0]);
    }

    #[test]
    fn a_block_is_what_is_further_in_than_the_line_before_it() {
        let folds = |text: &str| -> Vec<(usize, usize)> {
            let mut folds: Vec<_> = Indents(4)
                .fold_ranges(&Rope::from(text))
                .iter()
                .map(|fold| (fold.start_line, fold.end_line))
                .collect();

            folds.sort_unstable();
            folds
        };

        assert_eq!(folds(""), []);
        assert_eq!(folds("a\nb\n\n"), []);
        assert_eq!(folds("a {\n  b\n}"), [(0, 2)]);
        assert_eq!(
            folds("a:\r\n\r\n  b:\r\n    c\r\n\r\nd\r\n"),
            [(0, 4), (2, 4)]
        );
        // A tab is as wide as so many spaces, and the last block ends with the text.
        assert_eq!(folds("a\n    b\n\tc\n\t d"), [(0, 4), (2, 4)]);
    }

    #[test]
    fn a_press_beside_a_block_folds_it_and_a_place_in_it_opens_it() {
        let blue = json!([{ "start": 8, "end": 9, "background": "#0000ff" }]);
        let mut window = editor(json!({ "defaultValue": "a\n  b\n  c\nd", "folding": true }));

        // What is before it is as wide as what folds it.
        let is = |window: &mut Harness, line: usize| {
            window.color(24. + LETTER * 2.5, LINE * line as f32 + LINE - 2.)
        };

        give(&mut window, 1, blue, Json::Null);
        assert_eq!(is(&mut window, 2), BLUE);
        window.press(9., 10., MouseButton::Left);
        assert_eq!(is(&mut window, 2), RED);
        ask(&mut window, "goToLine", json!({ "line": 3 }));
        assert_eq!(is(&mut window, 2), BLUE);
    }

    #[test]
    fn what_can_be_folded_goes_by_the_props_as_they_are_now() {
        // The second line is a block of its own where a tab is wide, and not where it is narrow.
        let text = "a\n    b\n\tc\nd";
        let blue = json!([{ "start": 9, "end": 10, "background": "#0000ff" }]);
        let mut window = editor(json!({ "defaultValue": text }));

        give(&mut window, 1, blue, Json::Null);

        for (tab, folded) in [(8, true), (2, false), (8, true)] {
            for folds in [true, false] {
                let more = json!({ "folding": folds, "tabSize": tab });

                window.commit(json!([["props", 2, props(more)]]));
                window.draw();

                let before = if folds { 24. } else { 0. };
                let place = (before + LETTER * (tab as f32 + 0.5), LINE * 2. + 18.);

                assert_eq!(window.color(place.0, place.1), BLUE);

                if folds {
                    window.hover(9., 30.);
                    window.press(9., 30., MouseButton::Left);
                    assert_eq!(window.color(place.0, place.1) != BLUE, folded, "{tab}");
                }
            }
        }
    }

    #[test]
    fn a_line_is_gone_to_and_marked_and_scrolls_into_sight() {
        let text = vec!["ab"; 10_000].join("\n");
        let mut window = editor(json!({
            "activeLineColor": "#00ff00",
            "gutterColor": "#0000ff",
            "lineNumbers": true,
            "value": text,
        }));
        let marked = |window: &mut Harness| -> Vec<usize> {
            (0..5)
                .filter(|line| window.color(150., LINE * *line as f32 + 18.) == GREEN)
                .collect()
        };

        assert_eq!(marked(&mut window), [0]);
        assert_eq!(window.color(2., 10.), GREEN);
        assert_eq!(window.color(2., 30.), BLUE);

        let place = ask(&mut window, "goToLine", json!({ "line": 5000 }));

        assert_eq!(place["line"], 5000);
        assert_eq!(marked(&mut window).len(), 1);

        // It has not taken the keyboard, and what is past the end is the end.
        window.key("x");
        assert_eq!(changes(&mut window), [] as [&str; 0]);

        let place = ask(
            &mut window,
            "goToLine",
            json!({ "line": 1_000_000_000, "column": 1_000_000_000 }),
        );

        assert_eq!(
            (&place["line"], &place["column"]),
            (&json!(10_000), &json!(3))
        );
        assert_eq!(marked(&mut window).len(), 1);
    }

    #[test]
    fn a_line_that_does_not_fit_wraps_or_scrolls_sideways() {
        let text = format!("{}\nb", "a ".repeat(3000));
        let mut window = editor(json!({
            "defaultValue": text,
            "activeLineColor": "#00ff00",
            "softWrap": true,
        }));

        // All five rows of it are of the first line.
        assert_eq!(window.color(190., 98.), GREEN);

        window.commit(json!([[
            "props",
            2,
            props(json!({ "defaultValue": text, "activeLineColor": "#00ff00" }))
        ]]));
        window.draw();
        assert_eq!(window.color(190., 18.), GREEN);
        assert_eq!(window.color(190., 38.), RED);

        give(
            &mut window,
            1,
            json!([{ "start": 100, "end": 200, "background": "#0000ff" }]),
            Json::Null,
        );
        assert_eq!(window.color(100., 18.), GREEN);
        window.input(ScrollEvent {
            position: at(100., 50.),
            delta: ScrollDelta::Pixels(point(px(-700.), px(0.))),
            ..Default::default()
        });
        assert_eq!(window.color(100., 18.), BLUE);
    }

    #[test]
    fn without_numbers_the_text_starts_where_that_of_any_field_does() {
        let mut window = editor(json!({ "defaultValue": "a", "gutterColor": "#0000ff" }));

        assert_eq!(window.color(1., 30.), RED);
        window.commit(json!([[
            "props",
            2,
            props(json!({ "gutterColor": "#0000ff", "lineNumbers": true }))
        ]]));
        window.draw();
        assert_eq!(window.color(1., 30.), BLUE);
    }

    #[test]
    fn a_paste_has_line_breaks_of_one_kind_and_those_of_the_text_stay() {
        let mut window = editor(json!({ "defaultValue": "\r\nc" }));

        window.key("tab");
        window.update(|_, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string("a\r\n\tb".to_owned()));
        });
        keys(&mut window, &["cmd-v", "enter"]);
        assert_eq!(
            changes(&mut window),
            ["\"a\\n\\tb\\r\\nc\"", "\"a\\n\\tb\\n\\t\\r\\nc\""]
        );
    }

    #[test]
    fn a_screen_reader_is_told_of_the_text() {
        let props =
            props(json!({ "aria-label": "Code", "defaultValue": "ab", "lineNumbers": true }));
        let read = spoken(
            &[crate::module],
            Json::Array(node(2, "ui.editor", &props)),
            2,
        )
        .to_string();

        assert!(read.contains("MultilineTextInput"), "{read}");
        assert!(read.contains("Code") && read.contains("ab"), "{read}");
    }

    #[test]
    fn an_editor_that_is_gone_does_nothing_more() {
        let mut window = editor(json!({ "defaultValue": "ab" }));

        ask(&mut window, "selection", json!({}));

        // Asked for by one event, and gone by the next, before there was a frame to do it in.
        window.run(
            "{
                 const hears = __dispatch;
                 __dispatch = (kind, payload) => {
                     hears(kind, payload);
                     if (kind !== 'event') return;
                     const [{ type }] = [JSON.parse(payload)].flat();
                     if (type === 'keyDown') __host('native', JSON.stringify({
                         id: 2, method: 'editor.selection', module: 'ui', payload: { id: 2 },
                     }));
                     if (type === 'change')
                         __host('commit', JSON.stringify([['remove', 1, 2]]));
                 };
             }; ''",
        );
        keys(&mut window, &["tab", "x"]);

        let answers: Json = window
            .run("JSON.stringify(answers.splice(0))")
            .parse()
            .unwrap();

        assert_eq!(answers, json!([{ "id": 2, "error": GONE }]));
        assert_eq!(ask(&mut window, "selection", json!({})), Json::Null);
    }

    #[test]
    fn escape_is_for_tab_first_and_then_closes_the_popup_an_editor_is_in() {
        for (read_only, first) in [
            (false, &[][..]),
            (true, &[r#"change 4 {"open":false}"#][..]),
        ] {
            let props = json!({ "readOnly": read_only, "events": ["focus"] });
            let opens =
                [
                    dialog(3, WINDOW, [100., 20.]).holds([common::node(
                        10,
                        "ui.editor",
                        4,
                        &props,
                    )]),
                ];
            let mut window = answers(triggers(&opens), &opens);

            turn(&mut window, 4, true);
            layers::changes(&mut window);
            window.key("escape");
            assert_eq!(layers::changes(&mut window), first, "{read_only}");

            if !read_only {
                window.key("escape");
                assert_eq!(layers::changes(&mut window), [r#"change 4 {"open":false}"#]);
            }
        }
    }
}
