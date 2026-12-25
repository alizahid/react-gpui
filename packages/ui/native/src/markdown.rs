//! Markdown and HTML as a document. gpui-base reads and lays out the text, in the background once
//! it is long, and keeps what it has read as more comes. It has a look for each kind of thing in
//! one, which is taken off here, and the app's own put on from the parts the node has.

use std::{cell::RefCell, rc::Rc, sync::Arc};

use gpui_base::{
    SelectableText, Theme,
    text::{
        InlineElement, InlineRenderContext, MarkdownExtensions, MarkdownNode, MarkdownParseContext,
        MarkdownPlugin, TaskToggleEvent, TextView, TextViewState, TextViewStyle,
        markdown_ast as mdast,
    },
};
use react_gpui::{
    Node, edit,
    gpui::{
        AnyElement, App, CursorStyle, DefiniteLength, Hsla, ImageSource, InteractiveElement,
        IntoElement, ObjectFit, Overflow, ParentElement, Refineable, RenderOnce, SharedString,
        StyleRefinement, Styled, StyledImage, ViewElement, Window, div, img, px, rems,
        transparent_black,
    },
    json,
};

use crate::{
    nesting::{self, Deep},
    selection::alone,
};

/// The styles the app gives, each on a child of the node that says what it is for.
struct Parts {
    headings: [StyleRefinement; 6],
    link: StyleRefinement,
    code: StyleRefinement,
    code_block: StyleRefinement,
    blockquote: StyleRefinement,
    marker: StyleRefinement,
    table: StyleRefinement,
    head: StyleRefinement,
    cell: StyleRefinement,
    rule: StyleRefinement,
    image: StyleRefinement,
}

impl Parts {
    fn of(node: Node, window: &Window, cx: &App) -> Self {
        let parts = node.children(cx);
        let part = |name: &str| {
            parts
                .iter()
                .find(|part| part.prop("part", cx) == name)
                .map(|part| part.styled(StyleRefinement::default(), window, cx))
                .unwrap_or_default()
        };

        Self {
            headings: [1, 2, 3, 4, 5, 6].map(|level| part(&format!("heading{level}"))),
            link: part("link"),
            code: part("code"),
            code_block: part("codeBlock"),
            blockquote: part("blockquote"),
            marker: part("listMarker"),
            table: part("table"),
            head: part("tableHead"),
            cell: part("tableCell"),
            rule: part("rule"),
            image: part("image"),
        }
    }
}

/// One style over another.
fn over(mut under: StyleRefinement, style: &StyleRefinement) -> StyleRefinement {
    under.refine(style);
    under
}

/// A rule in Markdown, which gpui-base gives no style but a colour.
struct Rule(StyleRefinement);

impl MarkdownPlugin for Rule {
    fn is_block(&self) -> bool {
        true
    }

    fn name(&self) -> &str {
        "rule"
    }

    fn parse(&self, node: &mdast::Node, _: &MarkdownParseContext<'_>) -> Option<MarkdownNode> {
        matches!(node, mdast::Node::ThematicBreak(_))
            .then(|| MarkdownNode::new("rule", ()).text(""))
    }

    fn render(&self, _: &MarkdownNode, _: &mut Window, _: &mut App) -> impl IntoElement {
        let mut rule = div().w_full().h(px(1.));

        rule.style().refine(&self.0);
        rule
    }
}

/// An image in Markdown, which gpui-base gives no style at all.
struct Image(StyleRefinement, Node);

impl MarkdownPlugin for Image {
    fn name(&self) -> &str {
        "image"
    }

    fn parse(&self, node: &mdast::Node, _: &MarkdownParseContext<'_>) -> Option<MarkdownNode> {
        let mdast::Node::Image(image) = node else {
            return None;
        };

        Some(
            MarkdownNode::new("image", SharedString::from(image.url.clone()))
                .text(image.alt.clone())
                .accessibility_label(image.alt.clone()),
        )
    }

    fn render_inline(
        &self,
        node: &MarkdownNode,
        _: &InlineRenderContext,
        _: &mut Window,
        _: &mut App,
    ) -> Option<InlineElement> {
        let alt = SharedString::from(node.as_text().to_owned());
        let mut image = img(source(self.1, node.data::<SharedString>()?.clone()))
            .max_w_full()
            .object_fit(ObjectFit::Contain)
            .with_fallback(move || div().child(alt.clone()).into_any_element());

        image.style().refine(&self.0);
        Some(InlineElement::new(image))
    }
}

/// An image as the host has it for an `<Image>`.
fn source(node: Node, src: SharedString) -> ImageSource {
    ImageSource::Custom(Arc::new(move |window, cx| node.image(&src, window, cx)))
}

/// The document, which takes its colours and its size from the text style around it. That is known
/// only as it is laid out, which is when this is rendered.
struct Document {
    node: Node,
    html: bool,
    text: SharedString,
    parts: Parts,
    /// The space between blocks.
    gap: Option<DefiniteLength>,
    selection: Option<Hsla>,
    copied: bool,
    /// Too deep for gpui-base, so it is shown as it is written.
    deep: bool,
}

// `#[derive(IntoElement)]` needs a dependency on GPUI.
impl IntoElement for Document {
    type Element = ViewElement<Self>;

    fn into_element(self) -> Self::Element {
        ViewElement::new(self)
    }
}

impl RenderOnce for Document {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let Self {
            node, html, parts, ..
        } = self;
        let text = window.text_style();
        let rem = window.rem_size();
        let size = text.font_size.to_pixels(rem);
        let gap = match self.gap {
            Some(DefiniteLength::Absolute(gap)) => gap.to_pixels(rem) / rem,
            _ => 0.,
        };
        let clear = transparent_black();
        // What gpui-base would put on each, taken off.
        let bare = StyleRefinement::default;
        let headings = parts.headings.map(|style| {
            let heading = bare()
                .pt_0()
                .pb(rems(gap))
                .text_size(size)
                .line_height(text.line_height)
                .font_weight(text.font_weight)
                .text_color(text.color);

            over(heading, &style)
        });
        let mut code_block = bare()
            .p_0()
            .border_0()
            .text_size(size)
            .line_height(text.line_height)
            .whitespace_nowrap();
        let mut table = bare().border_0().bg(clear).text_size(size);

        // What is too wide for either is scrolled to, and does not make the document wider.
        code_block.overflow.x = Some(Overflow::Scroll);
        table.overflow.x = Some(Overflow::Scroll);

        let link = parts.link.text.color.unwrap_or(text.color);
        let style = TextViewStyle::default()
            .with_foreground(text.color)
            .with_muted_foreground(text.color)
            .with_link(link)
            .with_selection(
                self.selection
                    .unwrap_or_else(|| Theme::global(cx).tokens.colors.selection),
            )
            .with_code_background(clear)
            // The lines between the cells of a table.
            .with_border(parts.cell.border_color.unwrap_or(clear))
            // The tick in a box, which is filled with the colour of links.
            .with_dark(link.l > 0.5)
            .with_paragraph_gap(rems(gap))
            .with_heading(move |level| headings[usize::from(level.clamp(1, 6)) - 1].clone())
            .with_inline_code_style(over(bare().bg(clear).px_0(), &parts.code))
            .with_code_block(over(code_block, &parts.code_block))
            .with_list_style(parts.marker)
            .with_blockquote_style(over(bare().border_0().pl_0(), &parts.blockquote))
            .with_block_style("rule", bare().pb(rems(gap)))
            .with_table(over(table, &parts.table))
            .with_table_head(parts.head)
            .with_table_cell(over(bare().p_0(), &parts.cell));

        if self.deep {
            return SelectableText::new("text", self.text)
                .in_paint_order()
                .into_any_element();
        }

        if !html {
            // Or gpui-base would read the text twice, and first without what is added to it here,
            // of which `Deep` is one. So it finds what it keeps the text in made, and empty.
            window.with_id("text", |window| {
                window.use_keyed_state("text/state", cx, |_, cx| TextViewState::markdown("", cx))
            });
        }

        let shown = if html {
            TextView::html("text", self.text.clone())
        } else {
            TextView::markdown("text", self.text.clone()).markdown_extensions(
                MarkdownExtensions::default()
                    .plugin(Deep)
                    .plugin(Rule(parts.rule))
                    .plugin(Image(parts.image, node)),
            )
        };
        let text = self.text;

        shown
            .style(style)
            .w_full()
            .cursor(CursorStyle::IBeam)
            .selectable(!self.copied)
            .image_source(move |src| source(node, src.to_string().into()))
            // In place of the name of the language, which it writes over the code.
            .code_block_actions(|_, _, _| div())
            .on_link_click(move |href, click, _, cx| {
                // It tells of the right button too, which is for a menu.
                if !click.is_right_click() {
                    node.send("linkClick", json!({ "href": href }), cx);
                }
            })
            // To a footnote, and back from it.
            .on_reveal(move |line, window, cx| node.reveal(line, window, cx))
            .on_task_toggle(move |event, _, cx| {
                if let Some(value) = toggled(&text, event) {
                    let task = json!({ "checked": event.checked(), "value": value });

                    node.send("taskToggle", task, cx);
                }
            })
            .into_any_element()
    }
}

/// The text with the box of a task ticked, or not. Nothing if it has changed since it was read.
fn toggled(text: &str, event: &TaskToggleEvent) -> Option<String> {
    let range = event.marker_range();
    let mut value = text.to_owned();

    if !text.get(range.clone())?.starts_with('[') {
        return None;
    }

    value.replace_range(range, if event.checked() { "[x]" } else { "[ ]" });
    Some(value)
}

fn document(node: Node, html: bool, window: &mut Window, cx: &mut App) -> AnyElement {
    let (text, _) = node.text(window, cx);
    let copied = node.copied(cx);
    // It takes a while to find out, so only when the text is another.
    let read = node.keep(cx, |_| Rc::new(RefCell::new((String::new(), false))));
    let mut read = read.borrow_mut();

    if read.0 != text {
        let deep = if html {
            nesting::html
        } else {
            nesting::markdown
        };

        *read = (text.clone(), deep(&text));
    }

    let document = Document {
        node,
        html,
        text: text.into(),
        parts: Parts::of(node, window, cx),
        gap: node
            .styled(StyleRefinement::default(), window, cx)
            .gap
            .height,
        selection: node.color("selectionColor", cx),
        copied,
        deep: read.1,
    };
    let element = div()
        .id(node.id())
        .flex()
        .flex_col()
        .on_action(|_: &edit::SelectAll, window, cx| {
            window.dispatch_action(Box::new(gpui_base::input::SelectAll), cx);
        })
        .child(document);

    if copied {
        node.view(element, window, cx)
    } else {
        alone(node, element, window, cx)
    }
}

pub fn markdown(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    document(node, false, window, cx)
}

pub fn html(node: Node, window: &mut Window, cx: &mut App) -> AnyElement {
    document(node, true, window, cx)
}

#[cfg(test)]
mod tests {
    use react_gpui::{
        Json,
        gpui::MouseButton,
        harness::{Harness, WINDOW},
        json,
    };

    use crate::{
        common::tests::{node, told, window},
        selection::tests::{both, drag},
    };

    const GREEN: Option<[u8; 3]> = Some([0, 255, 0]);

    /// A document of this text, green on a white box as wide as the window, with these styles.
    fn document(kind: &str, value: &str, styles: &[(&str, Json)]) -> Harness {
        let style = json!({ "d": {
            "size": { "width": "300px", "height": "200px" },
            "background": "#ffffff",
            "text": { "color": "#00ff00", "font_size": "14px", "line_height": "20px" },
        } });
        let events = json!(["linkClick", "taskToggle"]);
        let mut nodes = vec![
            node(2, "view", WINDOW, &json!({ "style": [style] })),
            node(3, kind, 2, &json!({ "events": events })),
            vec![
                json!(["create", 300, "raw"]),
                json!(["text", 300, value]),
                json!(["append", 3, 300]),
            ],
        ];

        for (at, (part, style)) in (4..).zip(styles) {
            let props = json!({ "part": part, "style": [{ "d": style }] });

            nodes.push(node(at, "view", 3, &props));
        }

        window(nodes)
    }

    #[test]
    fn a_document_has_the_colour_around_it_and_no_look_of_its_own() {
        let blocks = [
            "███",
            "# ███",
            "###### ███",
            "> ███",
            "```rust\n███\n```",
            "[███](a)",
            "| ███ |\n| - |",
        ];

        for (kind, value) in blocks
            .map(|block| ("ui.markdown", block))
            .into_iter()
            .chain([
                ("ui.html", "<h1>███</h1>"),
                ("ui.html", "<pre>███</pre>"),
                ("ui.html", "<table><tr><td>███</td></tr></table>"),
            ])
        {
            let mut window = document(kind, value, &[]);

            if window.color(1., 10.).is_none() {
                return;
            }

            // It starts at the edge, and nothing is behind it, over it or below it.
            assert_eq!(window.color(2., 10.), GREEN, "{value}");

            for (x, y) in [(100., 10.), (290., 3.), (2., 24.), (290., 24.)] {
                assert_eq!(window.color(x, y), Some([255; 3]), "{value} {x} {y}");
            }
        }
    }

    #[test]
    fn each_kind_of_thing_in_a_document_has_a_style_of_its_own() {
        let red = || json!({ "text": { "color": "#ff0000" } });
        let behind = || json!({ "background": "#ff0000" });

        for (part, value, style, at) in [
            ("heading1", "# ███", red(), (2., 10.)),
            ("heading3", "### ███", red(), (2., 10.)),
            ("link", "[███](a)", red(), (2., 10.)),
            ("code", "`███`", red(), (2., 10.)),
            ("codeBlock", "```\na\n```", behind(), (290., 10.)),
            ("blockquote", "> ███", red(), (2., 10.)),
            ("table", "| a |\n| - |", behind(), (290., 10.)),
            ("tableHead", "| a |\n| - |", behind(), (290., 10.)),
            ("tableCell", "| a |\n| - |", behind(), (290., 10.)),
            ("rule", "---", behind(), (290., 0.5)),
        ] {
            let mut window = document("ui.markdown", value, &[(part, style.clone())]);

            if window.color(1., 10.).is_none() {
                return;
            }

            assert_eq!(window.color(at.0, at.1), Some([255, 0, 0]), "{part}");

            // And it is only on that.
            let mut other = document("ui.markdown", "███", &[(part, style)]);

            assert_eq!(other.color(2., 10.), GREEN, "{part}");
            assert_eq!(other.color(290., 10.), Some([255; 3]), "{part}");
        }
    }

    #[test]
    fn an_image_is_loaded_as_the_host_loads_one_and_has_a_style() {
        const RED: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";

        let wide = json!({ "size": { "width": "60px", "height": "60px" } });

        for (kind, value, styles, at) in [
            ("ui.markdown", format!("![a]({RED})"), vec![], 4.),
            (
                "ui.markdown",
                format!("![a]({RED})"),
                vec![("image", wide)],
                50.,
            ),
            ("ui.html", format!("<img src='{RED}'>"), vec![], 4.),
        ] {
            let mut window = document(kind, &value, &styles);

            window.draw();

            if let Some(color) = window.color(at, 12.) {
                assert_eq!(color, [255, 0, 0], "{kind} {at}");
                assert_eq!(window.color(70., 12.), Some([255; 3]), "{kind} {at}");
            }
        }

        // One that cannot be found is its `alt`.
        let mut window = document("ui.markdown", "![███](none.png)", &[]);

        window.draw();

        if let Some(color) = window.color(2., 10.) {
            assert_eq!(Some(color), GREEN);
        }
    }

    #[test]
    fn a_press_on_a_link_or_a_task_is_the_apps_to_answer() {
        let mut links = document("ui.markdown", "[██████](https://a.b/c)", &[]);

        links.press(10., 10., MouseButton::Right);
        assert_eq!(told(&mut links), [""; 0]);
        links.press(10., 10., MouseButton::Left);
        assert_eq!(
            told(&mut links),
            [r#"linkClick 3 {"href":"https://a.b/c"}"#]
        );
        links.key("tab");
        links.key("enter");
        assert_eq!(told(&mut links).len(), 1);

        let mut tasks = document("ui.markdown", "é\n\n- [ ] one\n- [x] two", &[]);

        tasks.press(6., 30., MouseButton::Left);
        tasks.press(6., 55., MouseButton::Left);
        assert_eq!(
            told(&mut tasks),
            [
                r#"taskToggle 3 {"checked":true,"value":"é\n\n- [x] one\n- [x] two"}"#,
                r#"taskToggle 3 {"checked":false,"value":"é\n\n- [ ] one\n- [ ] two"}"#,
            ]
        );
    }

    #[test]
    fn a_footnote_is_scrolled_to() {
        let value = "A[^1]\n\n".to_owned() + &"- a\n".repeat(20) + "\n[^1]: ███";
        let mut window = document("ui.markdown", &value, &[]);
        let scrolls = json!({ "d": {
            "size": { "width": "300px", "height": "100px" },
            "overflow": { "y": "Scroll" },
        } });

        window.commit(json!([["props", 2, { "events": ["scroll"], "style": [scrolls] }]]));
        window.key("tab");
        window.key("enter");

        for _ in 0..5 {
            window.wait(20);
        }

        let heard = window.heard();
        let last = heard.last().unwrap();

        // It is the last of the document.
        assert_eq!(
            (&last["type"], &last["y"]),
            (&json!("scroll"), &last["maxY"])
        );
        assert!(last["y"].as_f64() > Some(200.), "{last}");
    }

    #[test]
    fn a_text_that_grows_keeps_what_is_selected_in_it() {
        let mut value = "One **two**\n\nThree".to_owned();
        let mut window = document("ui.markdown", &value, &[]);

        drag(&mut window, (1., 10.), (290., 10.));
        assert_eq!(both(&mut window), ["One two"; 2]);

        // A word at a time, past where it is read in the background.
        for word in 0..1500 {
            value += if word % 40 == 0 { "\n\n" } else { " word" };

            if word % 50 == 0 {
                window.commit(json!([["text", 300, value]]));
            }
        }

        assert_eq!(both(&mut window), ["One two"; 2]);
    }

    /// What is selected by a drag over all of it.
    fn read(kind: &str, value: &str) -> String {
        let mut window = document(kind, value, &[]);

        // A long one is read after the frame it comes in.
        window.draw();
        drag(&mut window, (1., 10.), (299., 199.));

        let [selected, _] = both(&mut window);

        selected
    }

    #[test]
    fn a_text_that_nests_without_end_is_shown_as_it_is_written() {
        const MANY: usize = 3_000;

        let list = |deep| (0..deep).fold(String::new(), |all, at| all + &"  ".repeat(at) + "- a\n");

        for (kind, value) in [
            ("ui.markdown", "> ".repeat(MANY) + "a"),
            ("ui.markdown", "- ".repeat(MANY) + "a"),
            ("ui.markdown", "[^a]: ".repeat(MANY) + "a"),
            ("ui.markdown", "*a ".repeat(MANY) + &"b* ".repeat(MANY)),
            ("ui.markdown", "<div>".repeat(MANY) + "a"),
            // These the parser of Markdown takes, and gpui-base would not.
            ("ui.markdown", ">".repeat(400) + "a"),
            ("ui.markdown", "*a ".repeat(400) + &"b* ".repeat(400)),
            ("ui.markdown", list(200)),
            ("ui.html", "<ul><li>".repeat(MANY) + "a"),
            ("ui.html", "<b><i>".repeat(MANY) + "a"),
            ("ui.html", "<table><tr><td>".repeat(MANY) + "a"),
        ] {
            assert_eq!(read(kind, &value)[..10], value[..10]);
        }

        // As deep as it can be is not too deep for the stack, nor taken for more.
        for (kind, value) in [
            ("ui.markdown", "> ".repeat(30) + "a"),
            ("ui.markdown", "- ".repeat(15) + "a"),
            ("ui.markdown", list(15)),
            ("ui.markdown", "*a ".repeat(30) + &"b* ".repeat(30)),
            ("ui.html", "<div>".repeat(28) + "a"),
            ("ui.html", "<ul><li>".repeat(14) + "a"),
        ] {
            assert!(!read(kind, &value).starts_with(&value[..1]), "{value}");
        }
    }

    #[test]
    fn a_text_that_is_not_right_is_still_shown() {
        const MANY: usize = 10_000;

        for (kind, value) in [
            ("ui.markdown", "```\n<table><tr><td>**a [b](c".to_owned()),
            ("ui.markdown", "x".repeat(MANY)),
            ("ui.markdown", "[".repeat(MANY)),
            (
                "ui.markdown",
                "\u{202e}שלום 👩‍👩‍👧‍👦\0\r\n| a |\n|-|\n| b | c |".to_owned(),
            ),
            ("ui.html", "<table><tr><p <b>a</div></p a=\"".to_owned()),
            ("ui.html", "x".repeat(MANY)),
        ] {
            assert!(!read(kind, &value).is_empty(), "{value}");
        }
    }
}
