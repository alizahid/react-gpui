//! A text field, of one line or of many. Its text is gpui-base's to keep: typing never waits for
//! JavaScript, which hears of each change afterwards. If the `value` prop then says something
//! else, that is what the text becomes, which is what makes a field controlled.

use std::{
    cell::{Cell, RefCell},
    ops::Range,
    rc::Rc,
};

use gpui_base::{
    GlobalState, LayoutDirection, Scrollbar,
    actions::{SelectLeft, SelectRight},
    input::{self, InputBaseState, InputEditorStyle, InputEvent, InputModeKind},
};
use react_gpui::{
    Node, edit,
    gpui::{
        AnyElement, App, AppContext, Bounds, ContentMask, Context, CursorStyle, Div, Entity,
        EntityInputHandler, FocusHandle, Focusable, Hsla, InteractiveElement, IntoElement,
        MouseButton, MouseMoveEvent, ParentElement, PathBuilder, Pixels, RenderOnce, Role,
        SharedString, Stateful, StatefulInteractiveElement, Styled, Subscription, ViewElement,
        Window, canvas, div, fill, point, prelude::FluentBuilder, px, size,
    },
    json,
};

/// Where the keys of a field of many lines are bound: gpui-base's own context, inside this one.
pub const MANY: &str = "UiTextarea > Input";

/// As gpui-base has them: where each is, and whether the caret is at its start.
type Selections = Vec<(Range<usize>, bool)>;

/// What a field keeps from frame to frame.
pub struct Field<M: InputModeKind> {
    pub state: Entity<InputBaseState<M>>,
    /// How many times `value` was put in the place of a text that was not it.
    pub given: Cell<usize>,
    /// How far in its text starts, after the numbers of the lines of an editor.
    pub inset: Cell<Pixels>,
    /// How far out it goes, over a space gpui-base leaves beside numbers that are not there.
    pub out: Cell<Pixels>,
    /// The `value` it was last given, and what it made of that.
    tried: RefCell<(String, SharedString)>,
    /// The text as the app knows it: what it was last told, or gave.
    known: Rc<RefCell<SharedString>>,
    /// Whether its text was given while it could not be typed in, which scrolls nothing. The caret
    /// is brought into sight once it can. Not in an editor, where another text is another file.
    unseen: Cell<bool>,
    /// The text as a frame last had it, and what of it was selected.
    drawn: RefCell<(SharedString, Selections)>,
    /// What a field of many lines was last told: the fewest and the most rows it grows between,
    /// which are both one if it does not, and whether Return submits it.
    told: Cell<(usize, usize, bool)>,
    /// How wide the text was when it was last laid out.
    wide: Rc<Cell<Pixels>>,
    /// Where in the text a press on the padding was, while the button is held.
    from: Rc<Cell<Option<usize>>>,
    _heard: [Subscription; 3],
}

impl<M: InputModeKind> Field<M> {
    /// What it has the keyboard by.
    pub fn focus(&self, cx: &App) -> FocusHandle {
        self.state.focus_handle(cx)
    }

    pub fn is_empty(&self, cx: &App) -> bool {
        self.state.read(cx).value().is_empty()
    }
}

pub type Made<M> = fn(&mut Window, &mut Context<InputBaseState<M>>) -> InputBaseState<M>;

/// The node's field, with what its props say.
pub fn field<M: InputModeKind>(
    node: Node,
    make: Made<M>,
    window: &mut Window,
    cx: &mut App,
) -> Rc<Field<M>> {
    let field = node.keep(cx, |cx| {
        let state = cx.new(|cx| {
            let mut state = make(window, cx);

            if let Some(value) = node.prop("defaultValue", cx).as_str() {
                state.set_value(value.to_owned(), window, cx);
            }

            state
        });
        let known = Rc::new(RefCell::new(state.read(cx).value()));
        let heard = [
            // And not by gpui-base's `Change`, which says nothing of what is being composed.
            cx.observe(&state, {
                let known = known.clone();

                move |state, cx| {
                    let value = state.read(cx).value();

                    if *known.borrow() != value {
                        known.replace(value.clone());
                        node.send("change", json!({ "value": value }), cx);
                    }
                }
            }),
            cx.subscribe(&state, move |state, event, cx| {
                // This ends a composition, and `value` is to be looked at again.
                if let InputEvent::Blur = event {
                    state.update(cx, |_, cx| cx.notify());
                }

                // Return starts a line where there are many, unless the app wants it to submit.
                if let InputEvent::PressEnter { secondary, shift } = event
                    && (!M::MULTI_LINE || *secondary || !shift && node.flag("submitOnEnter", cx))
                {
                    node.send("submit", json!({ "value": state.read(cx).value() }), cx);
                }
            }),
            // Tab selects all of one line, so that what is typed next takes its place. What gives
            // the keyboard back, such as a dialog that closes, leaves the caret where it was.
            // Not `observe_keystrokes`, which does not hear a Tab that has moved the keyboard.
            cx.intercept_keystrokes({
                let state = state.downgrade();

                move |event, window, cx| {
                    let Some(state) = state.upgrade() else { return };
                    let focus = state.focus_handle(cx);

                    if !M::MULTI_LINE && event.keystroke.key == "tab" && !focus.is_focused(window) {
                        window.defer(cx, move |window, cx| {
                            if focus.is_focused(window) {
                                state.update(cx, |state, cx| state.select_all(window, cx));
                            }
                        });
                    }
                }
            }),
        ];

        Rc::new(Field {
            state,
            given: Cell::default(),
            inset: Cell::default(),
            out: Cell::default(),
            tried: RefCell::default(),
            known,
            unseen: Cell::new(true),
            drawn: RefCell::default(),
            told: Cell::new((1, 1, false)),
            wide: Rc::default(),
            from: Rc::default(),
            _heard: heard,
        })
    });
    let placeholder = node.prop("placeholder", cx);
    // gpui-base's does not wrap, so a field of many lines draws its own.
    let placeholder = placeholder
        .as_str()
        .filter(|_| !M::MULTI_LINE)
        .unwrap_or_default();
    let (disabled, readonly) = (node.flag("disabled", cx), node.flag("readOnly", cx));
    let value = node.prop("value", cx);

    field.state.update(cx, |state, cx| {
        // This asks for another frame, so it is not set to what it is. The next two see to that.
        if state.presentation().placeholder() != placeholder {
            state.set_placeholder(placeholder.to_owned(), window, cx);
        }

        state.set_disabled(disabled, cx);
        state.set_readonly(readonly, cx);

        // One that is disabled takes no edit, and may have the keyboard.
        let typed_in = !disabled && state.focus_handle(cx).is_focused(window);

        let unseen = typed_in && field.unseen.take() && !M::CODE_EDITOR;
        let text = state.value();
        // What an input method is composing is let be until it is done. A value the field does not
        // hold as it is, as one line does not hold two, is given to it once.
        let value = value.as_str().filter(|value| {
            text != *value
                && !state.is_composing()
                && *field.tried.borrow() != ((*value).to_owned(), text.clone())
        });

        let Some(value) = value else {
            // It is not there if a press has put it elsewhere, nor after the first text of many lines.
            if unseen && state.selections() == [(text.len()..text.len(), false)] {
                show_end(state, cx);
            }

            return;
        };

        let scroll = state.scroll_offset();

        if typed_in {
            revise(state, value, window, cx);
        } else {
            state.set_value(value.to_owned(), window, cx);
            field.unseen.set(true);

            // gpui-base puts the caret before many lines, and after one.
            if M::MULTI_LINE && !field.drawn.borrow().1.is_empty() {
                let end = state.value().len();

                state.set_selected_range(end..end, cx);
                state.set_scroll_offset(scroll, cx);
            }
        }

        // An edit that was refused is as if it was not made.
        let (was, selections) = field.drawn.take();

        if was == value {
            state.set_selections(selections, cx);
            state.set_scroll_offset(scroll, cx);
        }

        field.given.set(field.given.get() + 1);
        field.known.replace(state.value());
        *field.tried.borrow_mut() = (value.to_owned(), state.value());
    });

    let state = field.state.read(cx);

    field.drawn.replace((state.value(), state.selections()));

    field
}

/// Scrolls to the caret after the text.
fn show_end<M: InputModeKind>(state: &mut InputBaseState<M>, cx: &mut Context<InputBaseState<M>>) {
    if M::MULTI_LINE {
        // As far as it goes in the layout to come, which may wrap at another width.
        state.set_scroll_offset(point(px(0.), px(f32::MIN)), cx);
    } else if let Some(last) = state.prepaint_caret_geometry() {
        // By where it was drawn, with the room gpui-base leaves after it, which a border may take.
        // Its own way does not find the caret among the dots of a password.
        let over = last.cursor_bounds().left() + px(10.) - last.input_bounds().right();

        if over > px(0.) {
            state.set_scroll_offset(point(state.scroll_offset().x - over, px(0.)), cx);
        }
    }
}

/// Makes the text what JavaScript says it is while someone is writing in it: as an edit, which
/// leaves the caret and the scrolling alone, and forgets what could be undone.
fn revise<M: InputModeKind>(
    state: &mut InputBaseState<M>,
    value: &str,
    window: &mut Window,
    cx: &mut Context<InputBaseState<M>>,
) {
    let readonly = state.presentation().is_readonly();

    // Or it takes no edit.
    state.set_readonly(false, cx);

    let old = state.value();
    let mut selections = state.selections();
    let whole = !old.is_empty() && selections[0].0 == (0..old.len());
    let caret = state.cursor();
    // Before the same text as it was, so that an edit that was written another way ends where it
    // does. Or else as far in as it was.
    let place = match value.strip_suffix(&old[caret..]) {
        Some(head) => head.len(),
        None => value.floor_char_boundary(caret),
    };
    let (head, tail) = value.split_at(place);
    let split = old[..caret].encode_utf16().count();
    let end = old.encode_utf16().count();
    let ahead = old[..caret] != *head;

    if old[caret..] != *tail {
        state.replace_text_in_range(Some(split..end), tail, window, cx);
    }

    // Last, as an edit leaves the caret at its end. `set_selections` scrolls by the layout of the
    // frame before, in which a longer text does not have the place yet.
    if ahead {
        state.replace_text_in_range(Some(0..split), head, window, cx);
    }

    // All of it stays selected, as a number that Tab has come to does when an arrow key steps it.
    if whole {
        selections[0].0 = 0..state.value().len();
    }

    if !ahead || !selections[0].0.is_empty() {
        state.set_selections(selections, cx);
    }

    // Turned on, this forgets the edits.
    state.set_readonly(true, cx);
    state.set_readonly(readonly, cx);
}

/// The colours an editor has beside those of its text.
#[derive(Clone, Copy)]
struct Lines {
    /// Behind the line the caret is in.
    active: Option<Hsla>,
    /// Behind the numbers.
    gutter: Option<Hsla>,
    number: Option<Hsla>,
    /// The number of the line the caret is in.
    active_number: Option<Hsla>,
}

/// The text of a field, which takes its colours and the height of its rows from the text style
/// around it. That is known only as it is laid out, which is when this is rendered.
struct Written<M: InputModeKind> {
    field: Rc<Field<M>>,
    caret: Option<Hsla>,
    placeholder: Option<Hsla>,
    selection: Option<Hsla>,
    lines: Lines,
    /// What a field of many lines shows while it is empty.
    hint: Option<SharedString>,
    /// How many rows tall it is, unless it grows with its text or is of one line.
    rows: Option<usize>,
}

// `#[derive(IntoElement)]` needs a dependency on GPUI.
impl<M: InputModeKind> IntoElement for Written<M> {
    type Element = ViewElement<Self>;

    fn into_element(self) -> Self::Element {
        ViewElement::new(self)
    }
}

impl<M: InputModeKind> RenderOnce for Written<M> {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let text = window.text_style();
        let state = self.field.state.clone();
        let hint = self.placeholder.unwrap_or(text.color.opacity(0.5));
        // gpui-base draws the text of a field that is disabled at half its strength, and no more.
        let faded = if state.read(cx).presentation().is_disabled() {
            0.5
        } else {
            1.
        };
        let number = self.lines.number.unwrap_or(text.color.opacity(0.5));
        let number = number.opacity(faded);
        // gpui-base takes one that cannot be seen at all for one it was not given.
        let given = |color: Hsla| color.alpha(color.a.max(0.001));

        state.update(cx, |state, cx| {
            state.set_editor_style(InputEditorStyle {
                caret: given(self.caret.unwrap_or(text.color)),
                // An editor's placeholder is drawn here, and these are its lines' numbers.
                muted_foreground: given(if M::CODE_EDITOR { number } else { hint }),
                foreground: given(
                    self.lines
                        .active_number
                        .unwrap_or(text.color)
                        .opacity(faded),
                ),
                // Drawn here too.
                editor_gutter_background: Some(Hsla::transparent_black()),
                fold_icon_renderer: Some(Rc::new(move |_, folded| chevron(folded, number))),
                // None is gpui-base's own.
                selection: self.selection.map(given).unwrap_or_default(),
                ..InputEditorStyle::default()
            });

            if !M::MULTI_LINE {
                state.set_text_align(text.text_align, cx);

                return;
            }

            // gpui-base's own is for a light window.
            let thumb = text.color.opacity(0.4);

            state.set_scrollbar_renderer(Some(Rc::new(move |bar, _, _| {
                let scrollbar = if bar.axis().is_vertical() {
                    Scrollbar::vertical(&bar)
                } else {
                    Scrollbar::new(&bar)
                };

                scrollbar
                    .placement(bar.placement())
                    .styles(|styles| {
                        styles
                            .thumb(|it| it.bg(thumb))
                            .thumb_hover(|it| it.bg(thumb))
                            .thumb_active(|it| it.bg(thumb))
                    })
                    .into_any_element()
            })));
        });

        if !M::MULTI_LINE {
            return state.into_any_element();
        }

        let (wide, grows) = (self.field.wide.clone(), self.rows.is_none());
        let (fewest, most, _) = self.field.told.get();
        let rows = |count: usize| window.line_height() * count as f32;
        let hint = hint.opacity(faded);

        // Under the text. Of gpui-base's own the one is twice as strong over the other, and there
        // is neither without numbers.
        let (active, gutter) = (self.lines.active, self.lines.gutter);
        let out = self.field.out.get();
        let behind = (active.is_some() || gutter.is_some()).then(|| {
            let state = state.clone();

            canvas(
                |_, _, _| (),
                move |bounds, _, window, cx| {
                    let state = state.read(cx);
                    let line = state.row_bounds(state.cursor_position().line as usize);
                    let numbers = Bounds {
                        size: size(state.line_number_width() - out, bounds.size.height),
                        ..bounds
                    };

                    window.with_content_mask(Some(ContentMask { bounds }), |window| {
                        for (place, color) in [(Some(numbers), gutter), (line, active)] {
                            if let (Some(place), Some(color)) = (place, color) {
                                window.paint_quad(fill(place, color.opacity(faded)));
                            }
                        }
                    });
                },
            )
            .absolute()
            .inset_0()
        });

        let state = if out == px(0.) {
            state.into_any_element()
        } else {
            div()
                .flex()
                .flex_col()
                .flex_grow_1()
                .min_h_0()
                .ml(-out)
                .child(state)
                .into_any_element()
        };

        // Its height is a wish: it gives way to that of the frame around it, and the text scrolls.
        div()
            .flex()
            .flex_col()
            .w_full()
            .flex_grow_1()
            .flex_shrink_1()
            .min_h_0()
            .when_some(self.rows, |text, count| text.h(rows(count)))
            // gpui-base has one that grows be no shorter than it was at the width before.
            .on_children_prepainted(move |bounds, window, _| {
                let width = bounds[bounds.len() - 1].size.width;

                if wide.replace(width) != width && grows {
                    window.request_animation_frame();
                }
            })
            .children(behind)
            .map(|text| match self.hint {
                // Behind the field, which is then as tall as this.
                Some(words) => text
                    .overflow_hidden()
                    .when(grows, |text| text.min_h(rows(fewest)).max_h(rows(most)))
                    .child(
                        div()
                            .flex_none()
                            .w_0()
                            .min_w_full()
                            .pl(self.field.inset.get())
                            .text_left()
                            .text_color(hint)
                            .child(words),
                    )
                    .child(div().absolute().inset_0().flex().flex_col().child(state)),
                None => text.child(state),
            })
            .into_any_element()
    }
}

/// What folds the lines after it, and points at them, or where they were.
fn chevron(folded: bool, color: Hsla) -> AnyElement {
    canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            // Within a square, from its top left corner.
            let at = |x: f32, y: f32| {
                let (x, y) = if folded { (y, x) } else { (x, y) };

                bounds.origin + point(bounds.size.width * x, bounds.size.height * y)
            };
            let mut path = PathBuilder::stroke(px(1.25));

            path.move_to(at(0.25, 0.375));
            path.line_to(at(0.5, 0.625));
            path.line_to(at(0.75, 0.375));

            if let Ok(path) = path.build() {
                window.paint_path(path, color);
            }
        },
    )
    .size_full()
    .into_any_element()
}

/// The box a field is in, which is what the app styles.
pub fn frame<M: InputModeKind>(
    node: Node,
    field: &Rc<Field<M>>,
    rows: Option<usize>,
    window: &mut Window,
    cx: &mut App,
) -> Stateful<Div> {
    let state = &field.state;
    let focus = node.focus(Some(state.focus_handle(cx)), window, cx);
    let shown = state.read(cx).presentation();
    let placeholder = node.prop("placeholder", cx);
    let placeholder = placeholder
        .as_str()
        .filter(|words| !words.is_empty())
        .map(|words| SharedString::from(words.to_owned()));
    let text = Written {
        field: field.clone(),
        caret: node.color("caretColor", cx),
        placeholder: node.color("placeholderColor", cx),
        selection: node.color("selectionColor", cx),
        lines: Lines {
            active: node.color("activeLineColor", cx),
            gutter: node.color("gutterColor", cx),
            number: node.color("lineNumberColor", cx),
            active_number: node.color("activeLineNumberColor", cx),
        },
        hint: placeholder
            .clone()
            .filter(|_| M::MULTI_LINE && state.read(cx).value().is_empty()),
        rows,
    };
    let frame = div()
        .id(node.id())
        .flex()
        .role(if shown.is_masked() {
            Role::PasswordInput
        } else if M::MULTI_LINE {
            Role::MultilineTextInput
        } else {
            Role::TextInput
        })
        // A password is not read out.
        .when(!shown.is_masked(), |frame| {
            frame.aria_value(state.read(cx).value())
        })
        .when_some(placeholder, |frame, words| frame.aria_placeholder(words))
        .child(text);

    if node.flag("disabled", cx) {
        // gpui-base's gives itself the keyboard at a press, disabled or not.
        return frame.capture_any_mouse_down(|_, window, _| window.prevent_default());
    }

    /// Has the field do what the Edit menu asks, by gpui-base's own actions.
    macro_rules! edits {
        ($frame:expr, $($action:ident),*) => {
            $frame$(.on_action(|_: &edit::$action, window, cx| {
                window.dispatch_action(Box::new(input::$action), cx);
            }))*
        };
    }

    // A press on its padding is one on the text, and it is what a screen reader is told of. The
    // text has the same handle and is where Tab stops, or Shift-Tab would go from one to the
    // other: GPUI copies a handle as it was last said to be, so that is said of the text's last.
    let stop = focus.tab_stop;
    let frame = frame
        .cursor(CursorStyle::IBeam)
        .track_focus(&focus.clone().tab_stop(false));

    let _ = focus.tab_stop(stop);

    // A Space or Return that is let go is a click to GPUI, on what has the keyboard.
    let frame = frame.capture_key_up(|_, window, _| window.prevent_default());

    // The text is only as large as itself, so a press beside it is brought to it here.
    let frame = frame.on_mouse_down(MouseButton::Left, {
        let (state, from) = (state.clone(), field.from.clone());

        move |event, window, cx| {
            // The text around the field is not selected by it, as gpui-base sees to where the
            // field's own text is.
            GlobalState::suppress_text_selection(cx);

            // The text has had it.
            if window.default_prevented() {
                return;
            }

            state.update(cx, |state, cx| {
                let (mut at, wraps) = state.index_for_mouse_position(event.position);

                // The end of a row that wraps is where the next one starts, and gpui-base
                // would have the caret there.
                if wraps && state.value()[..at].ends_with(' ') {
                    at -= 1;
                }

                // With Shift, what is selected is so from where it was begun.
                let start = match state.selections().swap_remove(0) {
                    (range, true) if event.modifiers.shift => range.end,
                    (range, _) if event.modifiers.shift => range.start,
                    _ => at,
                };

                from.set(Some(start));
                state.set_selections(vec![(start.min(at)..start.max(at), at < start)], cx);
            });
        }
    });

    // The drag goes on outside the frame, where `on_mouse_move` hears nothing.
    let drag = canvas(|_, _, _| (), {
        let (state, from) = (state.clone(), field.from.clone());

        move |_, _, window, _| {
            window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                if !event.dragging() {
                    from.set(None);
                }

                let Some(from) = from.get().filter(|_| phase.capture()) else {
                    return;
                };

                state.update(cx, |state, cx| {
                    let (at, _) = state.index_for_mouse_position(event.position);
                    let (y, seen) = (event.position.y, state.input_bounds());
                    let mut scroll = state.scroll_offset();

                    // Or it would go back to where the drag began.
                    scroll.y -= (y - seen.bottom()).max(px(0.)) + (y - seen.top()).min(px(0.));
                    state.set_selections(vec![(from.min(at)..from.max(at), at < from)], cx);
                    state.set_scroll_offset(scroll, cx);
                });
            });
        }
    });
    let frame = frame.child(drag.absolute());

    // Lines end in one way whatever they were copied from, and one line has a space for what it
    // cannot hold. gpui-base sees to the rest.
    let frame = frame.capture_action({
        let state = state.clone();

        move |_: &input::Paste, window, cx| {
            let text = cx.read_from_clipboard().and_then(|item| item.text());
            let Some(text) = text else { return };
            let carets = state.read(cx).selections().len();

            // Each caret gets a line of its own.
            if carets > 1 && text.split_terminator('\n').count() == carets {
                return;
            }

            let text = text.replace("\r\n", "\n").replace('\r', "\n");
            let text = if M::MULTI_LINE {
                text
            } else {
                text.replace(['\n', '\t'], " ")
            };

            cx.stop_propagation();
            state.update(cx, |state, cx| {
                if state.is_editable() {
                    state.begin_undo_group();

                    // Or the colours of what it is put over, in an editor, would reach over all
                    // of it.
                    if M::CODE_EDITOR {
                        state.replace("", window, cx);
                    }

                    state.replace(text, window, cx);
                    state.end_undo_group();
                }
            });
        }
    });

    // gpui-base passes on a Return that submits, and GPUI writes what no one takes.
    let frame = frame.when(!node.flag("readOnly", cx), |frame| {
        frame.on_action(|_: &input::Enter, _, _| {})
    });

    let frame = edits!(frame, Undo, Redo, Cut, Copy, Paste, SelectAll);

    /// Has Left and Right go the way they point in a line that reads from right to left.
    /// gpui-base sees to that only while the whole app reads that way.
    macro_rules! mirrors {
        ($frame:expr, $($action:path),*) => {
            $frame$(.capture_action({
                let state = state.clone();

                move |_: &$action, _, cx| {
                    let text = state.read(cx);

                    // Each window is drawn again for it, so only for a text with a letter that can
                    // go that way, which all come after this one. A password shows none of its own.
                    if !text.presentation().is_masked()
                        && text.value().chars().any(|letter| letter >= '\u{590}')
                    {
                        LayoutDirection::Rtl.set_global(cx);
                        cx.defer(|cx| LayoutDirection::Ltr.set_global(cx));
                    }
                }
            })
            // At the end of the text the key goes on to what the field is in, such as a toolbar.
            .on_action(|_: &$action, _, cx| {
                LayoutDirection::Ltr.set_global(cx);
                cx.propagate();
            }))*
        };
    }

    mirrors!(
        frame,
        input::MoveLeft,
        input::MoveRight,
        input::MoveToPreviousWord,
        input::MoveToNextWord,
        SelectLeft,
        SelectRight,
        input::SelectToPreviousWordStart,
        input::SelectToNextWordEnd
    )
}

pub fn input(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let field = field(node, input::InputState::new, window, cx);
    let secure = node.flag("secure", cx);

    field.state.update(cx, |state, cx| {
        if state.presentation().is_masked() != secure {
            state.set_masked(secure, window, cx);
        }
    });

    let frame = frame(node, &field, None, window, cx).items_center();

    node.view(frame, window, cx)
}

pub fn textarea(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    let field = field(node, input::TextareaState::new, window, cx);
    let count = |name: &str| Some(node.prop(name, cx).as_u64()?.max(1) as usize);
    let (rows, most) = (count("rows"), count("maxRows"));
    let grows = node.flag("autoResize", cx);
    let (fewest, most) = if grows {
        (rows.unwrap_or(1), most.unwrap_or(usize::MAX))
    } else {
        (1, 1)
    };
    let told = (fewest, most, node.flag("submitOnEnter", cx));

    // Or on a Mac it keeps every gesture from the views around it, at its end too.
    // ponytail: one that began on a view around it still turns the text while it has more. Have
    // `scroll.rs` keep such a gesture from what a package draws if that gets in the way.
    field
        .state
        .update(cx, |state, cx| state.set_scroll_bounce(false, cx));

    // These ask for another frame too.
    if field.told.replace(told) != told {
        field.state.update(cx, |state, cx| {
            state.set_auto_grow(fewest, most, cx);
            state.set_submit_on_enter(told.2, cx);
        });
    }

    // As tall as a browser's.
    let rows = (!grows).then(|| rows.unwrap_or(2));
    let frame = frame(node, &field, rows, window, cx)
        .flex_col()
        .key_context("UiTextarea");

    node.view(frame, window, cx)
}

#[cfg(test)]
pub mod tests {
    use react_gpui::{
        Json,
        gpui::{
            ClipboardItem, Modifiers, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent,
            Point, ScrollDelta, ScrollEvent, TouchPhase, point, px,
        },
        harness::{Harness, WINDOW, at, spoken},
    };

    use super::*;
    use crate::layer::tests::{answers, changes, dialog, triggers, turn};

    const RED: Option<[u8; 3]> = Some([255, 0, 0]);
    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);

    /// A window in front with a field of this kind in it, node 2, whose app does what is in
    /// `with` with the value of each change: `value` is what it stores and gives back.
    pub fn window(kind: &str, props: &Json, with: &str) -> Harness {
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.activate();
        window.run(&format!(
            "globalThis.__dispatch = (kind, payload) => {{
                 if (kind !== 'event') return;
                 for (const event of [JSON.parse(payload)].flat()) {{
                     heard.push(event);
                     if (event.type === 'change') {{
                         let value = event.sent.value;
                         {with};
                         __host('commit', JSON.stringify([['props', event.id, {{ ...{props}, value }}]]));
                     }}
                 }}
             }}; ''"
        ));
        window.commit(Json::Array(node(2, kind, props)));
        window
    }

    pub fn node(id: u32, kind: &str, props: &Json) -> Vec<Json> {
        vec![
            json!(["create", id, kind]),
            json!(["props", id, props]),
            json!(["append", WINDOW, id]),
        ]
    }

    /// The box is red, and green while it has the keyboard.
    fn props(more: Json) -> Json {
        let mut props = json!({
            "events": ["change", "submit", "focus", "blur"],
            "style": [
                { "d": {
                    "size": { "width": "100px" },
                    "padding": { "left": "10px", "right": "10px", "top": "5px", "bottom": "5px" },
                    "background": "#ff0000",
                    "text": { "font_size": "10px", "line_height": "20px" },
                } },
                { "s": "focus", "d": { "background": "#00ff00" } },
            ],
        });

        props
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        props
    }

    /// What was heard, in short: `change ab`.
    fn told(window: &mut Harness) -> Vec<String> {
        window
            .heard()
            .iter()
            .map(|event| {
                let kind = event["type"].as_str().unwrap();

                match event["sent"]["value"].as_str() {
                    Some(value) => format!("{kind} {value}"),
                    None => format!("{kind} {}", event["id"]),
                }
            })
            .collect()
    }

    /// Presses these keys, one after another. `cmd` is Control where that is what there is.
    pub fn keys(window: &mut Harness, keys: &[&'static str]) {
        for key in keys {
            window.key(match *key {
                _ if cfg!(target_os = "macos") => key,
                "cmd-z" => "ctrl-z",
                "cmd-a" => "ctrl-a",
                "cmd-c" => "ctrl-c",
                "cmd-v" => "ctrl-v",
                "cmd-x" => "ctrl-x",
                "cmd-enter" => "ctrl-enter",
                key => key,
            });
        }
    }

    #[test]
    fn what_is_typed_is_told_and_the_caret_stays_as_the_app_changes_it() {
        let mut window = window("ui.input", &props(json!({})), "value = value.toUpperCase()");

        assert_eq!(window.color(3., 3.), RED);
        // On its padding.
        window.press(3., 3., MouseButton::Left);
        window.draw();
        assert_eq!(window.color(3., 3.), GREEN);
        keys(&mut window, &["a", "b", "c", "left", "x", "y", "enter"]);
        assert_eq!(
            told(&mut window),
            [
                "focus 2",
                "change a",
                "change Ab",
                "change ABc",
                "change ABxC",
                "change ABXyC",
                "submit ABXYC"
            ]
        );
    }

    #[test]
    fn an_edit_the_app_does_not_store_is_undone() {
        let mut window = window(
            "ui.input",
            &props(json!({ "value": "12" })),
            "value = /^\\d*$/.test(value) ? value : '12'",
        );

        keys(
            &mut window,
            &["tab", "end", "left", "a", "3", "cmd-z", "enter"],
        );
        assert_eq!(
            told(&mut window),
            [
                "focus 2",
                "change 1a2",
                "change 132",
                // The one that was refused is not there to go back to.
                "change 12",
                "submit 12"
            ]
        );
    }

    #[test]
    fn tab_into_one_line_selects_it_and_a_dialog_that_closes_does_not() {
        let props = json!({ "defaultValue": "ab", "events": ["change"] });
        let fields = ["ui.input", "ui.textarea", "ui.input"];
        let fields = (5..).zip(fields).map(|(id, kind)| node(id, kind, &props));
        let opens = [dialog(3, WINDOW, [200., 0.])];
        let mut window = answers(fields.chain(triggers(&opens)).collect(), &opens);

        keys(&mut window, &["tab", "x", "tab", "x", "tab", "tab"]);
        keys(&mut window, &["shift-tab", "x", "y"]);
        // Opened and closed over the last one.
        turn(&mut window, 4, true);
        window.key("escape");
        window.draw();
        window.key("z");
        assert_eq!(
            changes(&mut window),
            [
                r#"change 5 {"value":"x"}"#,
                r#"change 6 {"value":"xab"}"#,
                r#"change 7 {"value":"x"}"#,
                r#"change 7 {"value":"xy"}"#,
                r#"change 4 {"open":false}"#,
                r#"change 7 {"value":"xyz"}"#,
            ]
        );
    }

    #[test]
    fn a_field_with_no_value_keeps_its_own_text() {
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.activate();
        window.commit(Json::Array(node(
            2,
            "ui.input",
            &props(json!({ "defaultValue": "ab" })),
        )));
        keys(
            &mut window,
            &["tab", "end", "c", "shift-left", "backspace", "d"],
        );
        assert_eq!(
            told(&mut window),
            ["focus 2", "change abc", "change ab", "change abd"]
        );
    }

    #[test]
    fn a_value_one_line_does_not_hold_is_given_to_it_once() {
        let mut window = window("ui.input", &props(json!({ "value": "a\nb" })), "");

        window.draw();
        window.draw();
        assert_eq!(told(&mut window), [] as [&str; 0]);
        window.key("tab");
        window.key("c");

        let heard = told(&mut window);

        assert_eq!(heard.len(), 2, "{heard:?}");
        assert!(!heard[1].contains('\n'), "{heard:?}");
    }

    #[test]
    fn return_starts_a_line_where_there_are_many() {
        let mut window = window("ui.textarea", &props(json!({})), "");

        window.key("tab");
        keys(&mut window, &["a", "enter", "b", "cmd-enter"]);
        assert_eq!(
            told(&mut window),
            [
                "focus 2",
                "change a",
                "change a\n",
                "change a\nb",
                "submit a\nb"
            ]
        );

        window.commit(json!([[
            "props",
            2,
            props(json!({
                "submitOnEnter": true,
                "value": "a\nb",
            }))
        ]]));
        window.draw();
        keys(&mut window, &["enter", "shift-enter"]);
        assert_eq!(told(&mut window), ["submit a\nb", "change a\nb\n"]);
    }

    #[test]
    fn tab_goes_from_field_to_field_as_their_props_say() {
        let mut window = Harness::with(300., 200., &[crate::module]);
        let field = |id: u32, kind: &str, more: Json| node(id, kind, &props(more));

        window.activate();
        window.commit(Json::Array(
            [
                field(2, "ui.input", json!({})),
                field(3, "ui.textarea", json!({})),
                field(4, "ui.input", json!({ "disabled": true })),
                field(5, "ui.textarea", json!({ "tabIndex": -1 })),
                field(6, "ui.input", json!({ "tabIndex": 1 })),
            ]
            .concat(),
        ));

        let mut order = |key: &'static str| -> Vec<String> {
            (0..4)
                .flat_map(|_| {
                    window.key(key);
                    told(&mut window)
                })
                .filter(|event| event.starts_with("focus"))
                .collect()
        };

        assert_eq!(order("tab"), ["focus 6", "focus 2", "focus 3", "focus 6"]);
        assert_eq!(
            order("shift-tab"),
            ["focus 3", "focus 2", "focus 6", "focus 3"]
        );

        // A press reaches what Tab does not, unless that is disabled.
        window.press(20., 95., MouseButton::Left);
        assert_eq!(told(&mut window), [] as [&str; 0]);
        window.press(20., 125., MouseButton::Left);
        assert_eq!(told(&mut window), ["blur 3", "focus 5"]);

        // With nothing that is a stop, Tab goes nowhere, and comes back from it.
        window.commit(json!([
            ["remove", WINDOW, 2],
            ["remove", WINDOW, 3],
            ["remove", WINDOW, 6],
        ]));
        window.key("tab");
    }

    #[test]
    fn a_field_can_have_the_keyboard_from_the_start() {
        for kind in ["ui.input", "ui.textarea"] {
            let mut window = window(kind, &props(json!({ "autoFocus": true })), "");

            window.draw();
            window.key("a");
            assert_eq!(told(&mut window), ["focus 2", "change a"]);
            assert_eq!(window.color(3., 3.), GREEN);
        }
    }

    #[test]
    fn the_edit_menu_works_on_the_field_with_the_keyboard() {
        let mut window = window("ui.input", &props(json!({ "value": "ab" })), "");
        let can = |window: &mut Harness| {
            window.update(|window, cx| window.is_action_available(&edit::Paste, cx))
        };

        assert!(!can(&mut window));
        window.key("tab");
        assert!(can(&mut window));

        for action in [
            Box::new(edit::SelectAll) as Box<dyn react_gpui::gpui::Action>,
            Box::new(edit::Cut),
            Box::new(edit::Undo),
            Box::new(edit::Redo),
        ] {
            window.update(|window, cx| window.dispatch_action(action, cx));
            window.draw();
        }

        window.update(|_, cx| {
            let cut = cx.read_from_clipboard().and_then(|item| item.text());

            assert_eq!(cut.as_deref(), Some("ab"));
            cx.write_to_clipboard(ClipboardItem::new_string("c\nd".to_owned()));
        });
        window.update(|window, cx| window.dispatch_action(Box::new(edit::Paste), cx));
        window.draw();

        let heard = told(&mut window);

        assert_eq!(heard[..4], ["focus 2", "change ", "change ab", "change "]);
        assert!(!heard[4].contains('\n'), "{heard:?}");
    }

    #[test]
    fn a_password_is_not_copied_or_read_out() {
        let secure = props(json!({ "secure": true, "value": "ab", "aria-label": "Password" }));
        let mut window = window("ui.input", &secure, "");

        window.key("tab");
        window.update(|_, cx| cx.write_to_clipboard(ClipboardItem::new_string("z".to_owned())));
        keys(&mut window, &["cmd-a", "cmd-c", "cmd-x"]);
        window.update(|_, cx| {
            let copied = cx.read_from_clipboard().and_then(|item| item.text());

            assert_eq!(copied.as_deref(), Some("z"));
        });

        let read = spoken(
            &[crate::module],
            Json::Array(node(2, "ui.input", &secure)),
            2,
        );
        let read = read.to_string();

        assert!(read.contains("PasswordInput"), "{read}");
        assert!(read.contains("Password"), "{read}");
        assert!(!read.contains("\"ab\""), "{read}");
    }

    #[test]
    fn a_screen_reader_is_told_of_the_field_and_that_it_has_the_keyboard() {
        for (kind, role) in [
            ("ui.input", "TextInput"),
            ("ui.textarea", "MultilineTextInput"),
        ] {
            let named = props(json!({ "value": "ab", "aria-label": "Name" }));
            let read = spoken(&[crate::module], Json::Array(node(2, kind, &named)), 2);
            let focus = read["gpui_focus"].as_str().unwrap();
            let has = read["nodes"][focus]["aria"].to_string();

            for said in [role, "Name", "ab"] {
                assert!(has.contains(said), "{said}: {has}");
            }
        }
    }

    #[test]
    fn keys_a_field_has_no_use_for_go_to_what_it_is_in() {
        let mut window = Harness::with(300., 200., &[crate::module]);

        window.activate();
        window.commit(json!([
            ["create", 3, "view"],
            ["props", 3, { "events": ["keyDown"] }],
            ["append", WINDOW, 3],
            ["create", 2, "ui.input"],
            ["props", 2, props(json!({ "autoFocus": true, "defaultValue": "ab" }))],
            ["append", 3, 2],
        ]));
        window.draw();
        keys(&mut window, &["up", "down", "enter", "escape", "left"]);

        let keys: Vec<_> = window
            .heard()
            .iter()
            .filter_map(|event| event["key"].as_str().map(str::to_owned))
            .collect();

        assert_eq!(keys, ["up", "down", "escape"]);
    }

    #[test]
    fn a_shorter_text_can_take_the_place_of_one_that_is_selected() {
        let mut window = window("ui.input", &props(json!({ "value": "abcdef" })), "");

        window.key("tab");
        window.commit(json!([["props", 2, props(json!({ "value": "é" }))]]));
        keys(&mut window, &["cmd-a"]);
        window.commit(json!([["props", 2, props(json!({ "value": "" }))]]));
        window.key("x");
        assert_eq!(told(&mut window), ["focus 2", "change x"]);
    }

    #[test]
    fn a_text_that_is_all_selected_stays_so_as_the_app_changes_it() {
        let mut window = window("ui.input", &props(json!({ "value": "9" })), "");

        window.key("tab");
        window.commit(json!([["props", 2, props(json!({ "value": "10" }))]]));
        window.key("5");
        assert_eq!(told(&mut window), ["focus 2", "change 5"]);
    }

    /// How tall the field's box is, on a white window.
    fn tall(window: &mut Harness) -> Option<usize> {
        window.color(3., 3.)?;

        (0..200).find(|&y| window.color(3., y as f32 + 0.5) == Some([255; 3]))
    }

    #[test]
    fn a_field_is_as_tall_as_its_rows_or_its_style_or_its_text() {
        let lines = "a\nb\nc\nd";
        let height = |more: Json, height: Option<&str>| {
            let mut props = props(more);

            if let Some(height) = height {
                props["style"][0]["d"]["size"]["height"] = height.into();
            }

            tall(&mut window("ui.textarea", &props, ""))
        };
        let mut one = window("ui.input", &props(json!({ "value": "a" })), "");

        // Its padding is 10 of each.
        if let Some(tall) = tall(&mut one) {
            assert_eq!(tall, 30);
            assert_eq!(height(json!({ "value": lines }), None), Some(50));
            assert_eq!(height(json!({ "value": lines, "rows": 3 }), None), Some(70));
            assert_eq!(height(json!({ "value": lines }), Some("36px")), Some(36));
            assert_eq!(height(json!({ "value": lines }), Some("120px")), Some(120));
            assert_eq!(
                height(json!({ "value": lines, "autoResize": true }), None),
                Some(90)
            );
            assert_eq!(height(json!({ "autoResize": true }), None), Some(30));
            assert_eq!(
                height(
                    json!({ "value": lines, "autoResize": true, "maxRows": 3 }),
                    None
                ),
                Some(70)
            );
        }
    }

    #[test]
    fn a_text_that_does_not_fit_scrolls() {
        let mut window = window(
            "ui.textarea",
            &props(json!({ "value": "a\nb\nc\nd\ne\nf" })),
            "",
        );

        // It is wrapped to its width at the frame after its first.
        window.draw();
        window.input(ScrollEvent {
            position: at(50., 25.),
            delta: ScrollDelta::Lines(point(0., -3.)),
            ..ScrollEvent::default()
        });
        // On the second of the two rows it shows.
        window.press(50., 35., MouseButton::Left);
        window.key("x");
        assert_eq!(told(&mut window), ["focus 2", "change a\nb\nc\nd\nex\nf"]);
    }

    /// Presses these keys in a field whose app stores what it is told, and says what it was told.
    fn typed(window: &mut Harness, all: &[&'static str]) -> Vec<String> {
        told(window);
        keys(window, all);
        told(window)
    }

    #[test]
    fn a_value_given_while_a_field_has_no_keyboard_leaves_the_caret_after_it() {
        for kind in ["ui.input", "ui.textarea"] {
            let mut field = window(kind, &props(json!({ "value": "" })), "");

            keys(&mut field, &["tab", "h", "i"]);
            field.update(|window, cx| window.blur(cx));
            field.draw();
            field.commit(json!([["props", 2, props(json!({ "value": "hi there" }))]]));
            field.draw();
            assert_eq!(
                typed(&mut field, &["tab", "end", "x"])[1..],
                ["change hi therex"],
                "{kind}"
            );
        }
    }

    #[test]
    fn a_field_disabled_as_it_is_cleared_is_cleared() {
        for kind in ["ui.input", "ui.textarea"] {
            let mut field = window(kind, &props(json!({ "value": "" })), "");

            keys(&mut field, &["tab", "h", "i"]);
            field.commit(json!([[
                "props",
                2,
                props(json!({ "value": "", "disabled": true }))
            ]]));
            field.draw();
            field.commit(json!([["props", 2, props(json!({ "value": "" }))]]));
            field.draw();
            assert_eq!(typed(&mut field, &["x"]), ["change x"], "{kind}");
        }
    }

    #[test]
    fn what_is_being_composed_is_told_and_before_the_keyboard_goes() {
        let mut window = window("ui.input", &props(json!({ "value": "ab" })), "");

        let state = kept::<input::InputMode>(&mut window);

        keys(&mut window, &["tab", "end"]);

        for text in ["k", "ka", "か"] {
            window.update(|window, cx| {
                state.update(cx, |state, cx| {
                    state.replace_and_mark_text_in_range(None, text, None, window, cx);
                });
            });
            window.draw();
        }

        window.update(|window, cx| window.blur(cx));
        window.draw();
        assert_eq!(
            told(&mut window),
            [
                "focus 2",
                "change abk",
                "change abka",
                "change abか",
                "blur 2"
            ]
        );
    }

    #[test]
    fn a_paste_has_line_breaks_of_one_kind_or_none() {
        for (kind, told) in [
            ("ui.input", "change a b c d"),
            ("ui.textarea", "change a\nb\tc\nd"),
        ] {
            let mut window = window(kind, &props(json!({ "value": "" })), "");

            window.update(|_, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string("a\r\nb\tc\rd".into()));
            });
            window.key("tab");

            let paste = if cfg!(target_os = "macos") {
                "cmd-v"
            } else {
                "ctrl-v"
            };

            assert_eq!(typed(&mut window, &[paste]), [told]);
        }
    }

    #[test]
    fn a_value_one_line_cannot_hold_is_not_told_as_an_edit() {
        let mut window = window("ui.input", &props(json!({ "value": "" })), "");

        window.key("tab");
        window.commit(json!([["props", 2, props(json!({ "value": "one\ntwo" }))]]));
        window.draw();
        assert_eq!(told(&mut window), ["focus 2"]);
    }

    #[test]
    fn what_was_selected_is_again_after_an_edit_that_is_refused() {
        let with = "value = value.includes('!') ? value : '1234'";
        // `!` shows where the caret is, or what is selected.
        for (all, last) in [
            (&["left", "left", "delete", "!"][..], "change 12!34"),
            (&["left", "left", "backspace", "!"], "change 12!34"),
            (
                &["left", "shift-left", "shift-left", "x", "!"],
                "change 1!4",
            ),
            (&["cmd-a", "cmd-x", "!"], "change !"),
        ] {
            let mut window = window("ui.input", &props(json!({ "value": "1234" })), with);

            typed(&mut window, &["tab", "end"]);
            assert_eq!(typed(&mut window, all).last().unwrap(), last, "{all:?}");
        }
    }

    #[test]
    fn a_key_that_is_typed_is_not_a_click() {
        for kind in ["ui.input", "ui.textarea"] {
            for readonly in [false, true] {
                let mut props = props(json!({ "value": "", "readOnly": readonly }));

                props["events"] = json!(["click"]);

                let mut window = window(kind, &props, "");

                keys(&mut window, &["tab", "space", "enter"]);
                assert!(told(&mut window).is_empty(), "{kind}");
                // On its padding, and on its text.
                window.press(3., 3., MouseButton::Left);
                window.press(15., 15., MouseButton::Left);
                assert_eq!(told(&mut window), ["click 2", "click 2"], "{kind}");
            }
        }
    }

    #[test]
    fn a_press_on_the_padding_is_one_on_the_text_beside_it() {
        for kind in ["ui.input", "ui.textarea"] {
            for (from, to, last) in [
                (3., 3., "change xhello"),
                (97., 97., "change hellox"),
                (3., 97., "change x"),
                (97., 3., "change x"),
            ] {
                let mut window = window(kind, &props(json!({ "value": "hello" })), "");

                window.input(MouseDownEvent {
                    position: at(from, 15.),
                    click_count: 1,
                    ..MouseDownEvent::default()
                });
                window.input(MouseMoveEvent {
                    position: at(to, 15.),
                    pressed_button: Some(MouseButton::Left),
                    ..MouseMoveEvent::default()
                });
                window.input(MouseUpEvent {
                    position: at(to, 15.),
                    ..MouseUpEvent::default()
                });
                // A drag that began somewhere else.
                window.hover(200., 150.);
                window.input(MouseMoveEvent {
                    position: at(50., 15.),
                    pressed_button: Some(MouseButton::Left),
                    ..MouseMoveEvent::default()
                });
                window.key("x");
                assert_eq!(told(&mut window), ["focus 2", last], "{kind} {from} {to}");
            }
        }
    }

    #[test]
    fn a_placeholder_wraps_and_a_field_that_grows_is_as_tall_as_it() {
        let words = "Write a message to everyone in the channel";
        let mut field = window(
            "ui.textarea",
            &props(json!({ "autoResize": true, "placeholder": words })),
            "",
        );
        let Some(empty) = tall(&mut field) else {
            return;
        };

        // Two rows at the least, of 20 each, and its padding.
        assert!(empty >= 50, "{empty}");
        keys(&mut field, &["tab", "a"]);
        assert_eq!(field.color(3., 35.), Some([255; 3]));
        assert_eq!(told(&mut field), ["focus 2", "change a"]);
        keys(&mut field, &["backspace"]);
        field.draw();
        assert_eq!(field.color(3., 35.), GREEN);
    }

    #[test]
    fn a_field_that_grows_is_no_taller_than_its_text_once_it_gets_wider() {
        let wide = |width: &str| {
            let mut props =
                props(json!({ "autoResize": true, "value": "one two three four five six" }));

            props["style"][0]["d"]["size"]["width"] = width.into();
            props
        };
        let mut window = window("ui.textarea", &wide("60px"), "");

        let asks =
            |window: &mut Harness| window.update(|window, cx| window.simulate_next_frame(cx)) > 0;

        window.draw();
        asks(&mut window);
        assert!(!asks(&mut window));

        let Some(narrow) = tall(&mut window) else {
            return;
        };

        assert!(narrow > 60, "{narrow}");
        // It is as tall as before for the one frame, and asks for the one that puts it right.
        window.commit(json!([["props", 2, wide("290px")]]));
        assert!(asks(&mut window));
        window.draw();
        assert_eq!(tall(&mut window), Some(30));
        assert!(!asks(&mut window));
    }

    #[test]
    fn a_page_scrolls_on_past_a_text_that_is_at_its_end() {
        let mut window = Harness::with(100., 100., &[crate::module]);
        let mut field = props(json!({ "value": "a\nb\nc" }));

        field["style"][0]["d"]["flex_shrink"] = json!(0.);
        window.commit(json!([
            ["create", 3, "view"],
            ["props", 3, { "events": ["scroll"], "style": [{ "d": {
                "size": { "width": "100px", "height": "100px" },
                "overflow": { "y": "Scroll" },
            } }] }],
            ["append", WINDOW, 3],
            ["create", 2, "ui.textarea"],
            ["props", 2, field],
            ["append", 3, 2],
            ["create", 4, "view"],
            ["props", 4, { "style": [{ "d": {
                "size": { "width": "100px", "height": "500px" },
                "flex_shrink": 0.,
            } }] }],
            ["append", 3, 4],
        ]));
        window.draw();

        // It has a row of 20 to go. The gesture that takes it there is its own, and the next is
        // the page's.
        for moved in [0, 3] {
            for phase in [TouchPhase::Started, TouchPhase::Moved, TouchPhase::Moved] {
                window.input(ScrollEvent {
                    position: at(50., 25.),
                    delta: ScrollDelta::Pixels(point(px(0.), px(-10.))),
                    touch_phase: phase,
                    ..ScrollEvent::default()
                });
            }

            assert_eq!(window.heard().len(), moved);
        }
    }

    /// What gpui-base keeps for the field, node 2.
    fn kept<M: InputModeKind>(window: &mut Harness) -> Entity<InputBaseState<M>> {
        window.update(|_, cx| {
            let node = Node::find(&json!(2), cx).unwrap();
            let field: Rc<Field<M>> = node.keep(cx, |_| unreachable!());

            field.state.clone()
        })
    }

    /// Presses at one place and lets go at another, with nothing between them if they are one.
    fn drag(window: &mut Harness, from: (f32, f32), to: (f32, f32), shift: bool) {
        window.input(MouseDownEvent {
            position: at(from.0, from.1),
            click_count: 1,
            modifiers: Modifiers {
                shift,
                ..Modifiers::default()
            },
            ..MouseDownEvent::default()
        });

        if to != from {
            window.input(MouseMoveEvent {
                position: at(to.0, to.1),
                pressed_button: Some(MouseButton::Left),
                ..MouseMoveEvent::default()
            });
        }

        window.input(MouseUpEvent {
            position: at(to.0, to.1),
            ..MouseUpEvent::default()
        });
    }

    #[test]
    fn a_press_beside_the_text_does_what_one_on_it_does() {
        // On the text and then on the padding: a drag that leaves the field, and a press with Shift.
        for x in [11., 3.] {
            let mut window = window("ui.input", &props(json!({ "value": "hello" })), "");

            drag(&mut window, (x, 15.), (250., 15.), false);
            assert_eq!(typed(&mut window, &["x"]), ["change x"], "{x}");
        }

        for x in [85., 97.] {
            let mut window = window("ui.input", &props(json!({ "value": "hello" })), "");

            drag(&mut window, (11., 15.), (11., 15.), false);
            drag(&mut window, (x, 15.), (x, 15.), true);
            assert_eq!(typed(&mut window, &["x"]), ["change x"], "{x}");
        }

        // The caret is on the row that was pressed, and not on the one it wraps to.
        for x in [88., 97.] {
            let text = json!({ "value": "aaaa bbbb cccc dddd eeee ffff", "rows": 4 });
            let mut window = window("ui.textarea", &props(text), "");

            window.draw();
            drag(&mut window, (x, 15.), (x, 15.), false);

            let state = kept::<input::TextareaMode>(&mut window);
            let caret = window.update(|_, cx| state.read(cx).cursor_layout().unwrap().0);

            assert!(caret.origin.y < px(20.), "{x}: {caret:?}");
        }
    }

    #[test]
    fn a_composition_that_ends_as_the_keyboard_goes_is_what_the_app_made_of_it() {
        let mut window = window("ui.input", &props(json!({ "value": "12" })), "value = '12'");
        // Only the frames that something asks for.
        let settle = |window: &mut Harness| {
            for _ in 0..5 {
                window.update(|window, cx| window.simulate_next_frame(cx));
            }
        };

        window.key("tab");

        let state = kept::<input::InputMode>(&mut window);

        settle(&mut window);
        window.update(|window, cx| {
            state.update(cx, |state, cx| {
                state.replace_and_mark_text_in_range(None, "ka", None, window, cx);
            });
        });
        window.update(|window, cx| window.blur(cx));
        settle(&mut window);
        assert_eq!(window.update(|_, cx| state.read(cx).value()), "12");
    }

    #[test]
    fn a_paste_is_seen_and_goes_to_each_caret_by_the_line() {
        let paste = if cfg!(target_os = "macos") {
            "cmd-v"
        } else {
            "ctrl-v"
        };
        let copy = |window: &mut Harness, text: &str| {
            window.update(|_, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string(text.to_owned()));
            });
        };

        for end in ["\n", "\r\n"] {
            let mut field = window("ui.textarea", &props(json!({ "value": "" })), "");
            let state = kept::<input::TextareaMode>(&mut field);

            field.key("tab");
            copy(&mut field, &["1", "2", "3", "4"].join(end));
            field.key(paste);
            field.draw();
            // Two rows of the four are in its box.
            assert_eq!(
                field.update(|_, cx| state.read(cx).scroll_offset().y),
                px(-40.),
                "{end:?}"
            );

            let mut field = window("ui.textarea", &props(json!({ "value": "a\nb\nc" })), "");
            let state = kept::<input::TextareaMode>(&mut field);

            field.key("tab");
            copy(&mut field, &["1", "2", "3"].join(end));
            field.update(|_, cx| {
                state.update(cx, |state, cx| {
                    let carets = [1, 3, 5].map(|at| (at..at, false));

                    state.set_selections(carets.into(), cx);
                });
            });
            assert_eq!(
                typed(&mut field, &[paste]),
                ["change a1\nb2\nc3"],
                "{end:?}"
            );
        }
    }

    #[test]
    fn the_caret_after_a_value_given_without_the_keyboard_shows_once_it_has_it() {
        /// How far the text has scrolled, and whether the caret is in sight.
        fn seen(window: &mut Harness, kind: &str) -> (Point<Pixels>, bool) {
            fn of<M: InputModeKind>(window: &mut Harness) -> (Point<Pixels>, bool) {
                let state = kept::<M>(window);

                window.draw();
                window.draw();
                window.update(|_, cx| {
                    let state = state.read(cx);
                    let last = state.prepaint_caret_geometry().unwrap();
                    let (caret, field) = (last.cursor_bounds(), last.input_bounds());

                    (state.scroll_offset(), field.contains(&caret.center()))
                })
            }

            match kind {
                "ui.input" => of::<input::InputMode>(window),
                "ui.textarea" => of::<input::TextareaMode>(window),
                _ => of::<input::EditorMode>(window),
            }
        }

        let focus = |window: &mut Harness| {
            window.run("__host('focus', JSON.stringify({ id: 2, focus: true })); ''");
        };
        let tab = |window: &mut Harness| window.key("tab");
        let press = |window: &mut Harness| window.press(12., 15., MouseButton::Left);
        let still = point(px(0.), px(0.));
        let line = "W".repeat(40);
        let lines = "a\nb\nc\nd\ne\nf";
        // This wraps into one more row beside a border.
        let border = json!([
            props(json!({}))["style"][0],
            { "s": "focus", "d": { "border_widths": {
                "left": "4px", "right": "4px", "top": "0px", "bottom": "0px"
            } } },
        ]);

        for (kind, value, more, act, shows) in [
            (
                "ui.textarea",
                lines,
                json!({}),
                focus as fn(&mut Harness),
                true,
            ),
            ("ui.textarea", lines, json!({}), tab, true),
            (
                "ui.textarea",
                "a b c d e f g h i j k l m n o p q r s t",
                json!({ "style": border }),
                focus,
                true,
            ),
            ("ui.input", &line, json!({}), focus, true),
            ("ui.input", &line, json!({ "style": border }), focus, true),
            ("ui.input", &line, json!({ "secure": true }), focus, true),
            // Tab selects one line.
            ("ui.input", &line, json!({}), tab, false),
            // Another text is another file.
            ("ui.editor", lines, json!({ "rows": 2 }), focus, false),
        ] {
            let with = |value: &str| {
                let mut all = props(more.clone());

                all["value"] = json!(value);
                all
            };
            let mut field = window(kind, &with(""), "");

            field.commit(json!([["props", 2, with(value)]]));
            // What shows stays as it is until then.
            assert_eq!(seen(&mut field, kind), (still, false), "{kind} {more}");
            act(&mut field);
            assert_eq!(seen(&mut field, kind).1, shows, "{kind} {more}");
        }

        // A press puts the caret where it is. A text given as the field is enabled again is an edit,
        // which scrolls by itself.
        for (kind, value) in [("ui.input", &*line), ("ui.textarea", lines)] {
            let text = json!([["props", 2, props(json!({ "value": value }))]]);
            let sent = json!([["props", 2, props(json!({ "value": "", "disabled": true }))]]);
            let mut field = window(kind, &props(json!({ "value": "" })), "");

            field.commit(text.clone());
            press(&mut field);
            assert_eq!(seen(&mut field, kind), (still, true), "{kind}");
            field.commit(sent);
            field.draw();
            field.commit(text);
            assert!(seen(&mut field, kind).1, "{kind}");
        }

        let mut field = window("ui.input", &props(json!({ "defaultValue": line })), "");

        focus(&mut field);
        assert!(seen(&mut field, "ui.input").1);
    }

    #[test]
    fn an_edit_that_is_refused_scrolls_nothing() {
        let mut window = window(
            "ui.textarea",
            &props(json!({ "value": "a\nb\nc\nd\ne\nf" })),
            "value = 'a\\nb\\nc\\nd\\ne\\nf'",
        );
        let state = kept::<input::TextareaMode>(&mut window);
        let scroll = |window: &mut Harness| window.update(|_, cx| state.read(cx).scroll_offset().y);

        window.draw();
        keys(
            &mut window,
            &["tab", "down", "down", "down", "down", "cmd-a"],
        );
        window.draw();

        let before = scroll(&mut window);

        assert!(before < px(0.));
        window.key("x");
        window.draw();
        assert_eq!(scroll(&mut window), before);
    }

    #[test]
    fn a_long_placeholder_takes_no_room_from_what_is_beside_the_field() {
        for kind in ["ui.input", "ui.textarea"] {
            let mut window = Harness::with(300., 200., &[crate::module]);
            let mut field =
                props(json!({ "placeholder": "Write a message to everyone ".repeat(4) }));
            let style = &mut field["style"][0]["d"];

            // `flex: 1`
            style["size"] = json!({});
            style["flex_grow"] = json!(1.);
            style["flex_shrink"] = json!(1.);
            style["flex_basis"] = json!("0%");
            window.commit(json!([
                ["create", 3, "view"],
                ["props", 3, { "style": [{ "d": {
                    "size": { "width": "300px", "height": "100px" },
                    "flex_direction": "Row",
                } }] }],
                ["append", WINDOW, 3],
                ["create", 2, kind],
                ["props", 2, field],
                ["append", 3, 2],
                ["create", 4, "view"],
                ["props", 4, { "style": [{ "d": {
                    "size": { "width": "50px", "height": "50px" },
                    "background": "#0000ff",
                    "flex_shrink": 0.,
                } }] }],
                ["append", 3, 4],
            ]));
            window.draw();

            if let Some(color) = window.color(255., 2.) {
                assert_eq!(color, [0, 0, 255], "{kind}");
            }
        }
    }

    #[test]
    fn left_and_right_go_the_way_they_point_in_a_line_that_reads_from_the_right() {
        // The caret is after the last letter, on the left. `!` is put where it goes.
        for (value, keys, last) in [
            (
                "\u{5d0}\u{5d1}\u{5d2}",
                &["right", "!"][..],
                "change \u{5d0}\u{5d1}!\u{5d2}",
            ),
            (
                "\u{5d0}\u{5d1}\u{5d2}",
                &["left", "!"],
                "change \u{5d0}\u{5d1}\u{5d2}!",
            ),
            ("abc", &["left", "!"], "change ab!c"),
        ] {
            let mut window = window("ui.input", &props(json!({ "value": value })), "");

            typed(&mut window, &["tab", "end"]);
            assert_eq!(typed(&mut window, keys).last().unwrap(), last, "{keys:?}");
        }
    }

    #[test]
    fn left_goes_left_in_a_password_whatever_its_letters() {
        let value = "\u{5d0}\u{5d1}\u{5d2}";
        let props = props(json!({ "value": value, "secure": true }));
        let mut window = window("ui.input", &props, "");

        typed(&mut window, &["tab", "end"]);
        assert_eq!(
            typed(&mut window, &["left", "!"]).last().unwrap(),
            "change \u{5d0}\u{5d1}!\u{5d2}"
        );
    }
}
