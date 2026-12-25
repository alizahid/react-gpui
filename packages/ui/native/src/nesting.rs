//! How deep a text nests. gpui-base reads what is in a quote, a list or a tag by calling itself for
//! it, and draws it so too, as GPUI does. A text with thousands of one in another would use up the
//! stack, which ends the app, and a text is often not the app's own. So what nests too deep is shown
//! as it is written.

use gpui_base::{
    SelectableText,
    text::{MarkdownNode, MarkdownParseContext, MarkdownPlugin, markdown_ast::Node},
};
use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::RcDom;
use react_gpui::gpui::{App, IntoElement, Window};

/// Deeper than anyone writes, and a good way from the end of the stack of a thread of the system's,
/// which is where a long text is read.
const DEEPEST: usize = 32;

/// How deep Markdown can nest before its parser itself may run out of stack, with room to spare.
const MOST: usize = 500;

/// Whether HTML nests too deep.
pub fn html(text: &str) -> bool {
    // It takes a tag to nest, and most texts have too few to look any further.
    if text.matches('<').count() < DEEPEST {
        return false;
    }

    // ponytail: this is not done in the background, and takes seconds for a hundred thousand tags in
    // one another. Do it there, and show nothing until it is done, if such a text ever comes.
    let dom = parse_document(RcDom::default(), Default::default()).one(text);
    let mut left = vec![(dom.document.clone(), 0)];

    while let Some((node, depth)) = left.pop() {
        if depth > DEEPEST {
            return true;
        }

        let children = node.children.borrow();

        left.extend(children.iter().map(|child| (child.clone(), depth + 1)));
    }

    false
}

/// Whether Markdown may nest so deep that not even its parser is to have it. It is a guess, and too
/// high: [`Deep`] looks at what the parser found.
pub fn markdown(text: &str) -> bool {
    let mut marks = 0;

    text.lines().any(|line| {
        // Quotes and lists nest by what a line begins with, each by a column or more.
        let columns = line
            .bytes()
            .take_while(|byte| b" \t>+-*.)0123456789".contains(byte))
            .map(|byte| if byte == b'\t' { 4 } else { 1 })
            .sum::<usize>()
            // Notes, `[^1]: `, do too.
            + line.matches("]:").count();

        // Emphasis nests in a paragraph, which an empty line ends, by a mark on either side.
        marks = if line.trim().is_empty() {
            0
        } else {
            let line = line.as_bytes();
            let word = |at: usize| line.get(at).is_some_and(u8::is_ascii_alphanumeric);

            marks
                + (0..line.len())
                    .filter(|&at| match line[at] {
                        b'*' | b'~' => true,
                        // Not in a name such as `read_to_end`, of which code is full.
                        b'_' => at == 0 || !word(at - 1) || !word(at + 1),
                        _ => false,
                    })
                    .count()
        };

        columns > MOST || marks > MOST * 2
    })
}

/// A block of Markdown that nests too deep.
pub struct Deep;

impl MarkdownPlugin for Deep {
    fn is_block(&self) -> bool {
        true
    }

    fn name(&self) -> &str {
        "deep"
    }

    fn parse(&self, block: &Node, cx: &MarkdownParseContext<'_>) -> Option<MarkdownNode> {
        let mut left = vec![(block, 0)];

        while let Some((node, depth)) = left.pop() {
            if depth > DEEPEST || matches!(node, Node::Html(tags) if html(&tags.value)) {
                // Where it is in the text is what tells it from another.
                let at = cx.offset() + block.position()?.start.offset;
                let source = cx.node_source(block)?.to_owned();

                return Some(MarkdownNode::new("deep", at).text(source));
            }

            left.extend(
                node.children()
                    .into_iter()
                    .flatten()
                    .map(|child| (child, depth + 1)),
            );
        }

        None
    }

    fn render(&self, node: &MarkdownNode, _: &mut Window, _: &mut App) -> impl IntoElement {
        let at = node.data::<usize>().copied().unwrap_or_default();

        SelectableText::new(("deep", at), node.as_text().to_owned()).in_paint_order()
    }
}
