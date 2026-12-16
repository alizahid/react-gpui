//! A `<Text>` and the `<Text>`s nested in it, as the one string GPUI draws.

use std::ops::Range;

use gpui::{HighlightStyle, Refineable, StyleRefinement};

use crate::tree::{Node, State};

#[derive(Default)]
pub(crate) struct Paragraph {
    pub text: String,
    /// The style of each run of the text that has one. They are in order and none overlaps,
    /// which GPUI takes for granted.
    pub highlights: Vec<(Range<usize>, HighlightStyle)>,
    /// What a click in each range is for: a nested `<Text>` with an `onClick`, and all that is
    /// in it. One inside another comes before it, so it hears of the click first, as a view does.
    pub links: Vec<(Range<usize>, u32)>,
}

impl Paragraph {
    pub(crate) fn of(state: &State, node: &Node, width: f32) -> Self {
        let mut paragraph = Self::default();

        paragraph.collect(state, node, width, &StyleRefinement::default());
        paragraph
    }

    /// `around` is the style of the nested `<Text>`s this is in, which it has too.
    fn collect(&mut self, state: &State, node: &Node, width: f32, around: &StyleRefinement) {
        for &id in &node.children {
            let Some(child) = state.nodes.get(&id) else {
                continue;
            };
            let start = self.text.len();

            match child.kind.as_str() {
                "raw" => {
                    self.text.push_str(&child.text);

                    let highlight = HighlightStyle {
                        color: around.text.color,
                        font_weight: around.text.font_weight,
                        font_style: around.text.font_style,
                        background_color: around.text.background_color,
                        underline: around.text.underline,
                        strikethrough: around.text.strikethrough,
                        ..Default::default()
                    };

                    if highlight != HighlightStyle::default() && !child.text.is_empty() {
                        self.highlights.push((start..self.text.len(), highlight));
                    }
                }
                // What its tooltip shows is not part of what a `<Text>` says.
                "tooltip" => {}
                _ => {
                    let mut style = around.clone();

                    for rule in child
                        .rules
                        .iter()
                        .filter(|rule| rule.pseudo.is_none() && rule.min_width <= width)
                    {
                        style.refine(&rule.style);
                    }

                    self.collect(state, child, width, &style);

                    if child.events.contains("click") && self.text.len() > start {
                        self.links.push((start..self.text.len(), id));
                    }
                }
            }
        }
    }
}

/// Whether a nested `<Text>` of this one takes clicks.
pub(crate) fn linked(state: &State, node: &Node) -> bool {
    node.children
        .iter()
        .filter_map(|id| state.nodes.get(id))
        .filter(|child| child.kind != "tooltip")
        .any(|child| child.events.contains("click") || linked(state, child))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn texts_in_texts_are_one_string_with_runs_that_do_not_overlap() {
        let mut state = State::default();

        // a <Text bold onClick>b <Text italic onClick>c</Text></Text> d
        state.commit(json!([
            ["create", 1, "paragraph"],
            ["create", 2, "raw"], ["text", 2, "a "],
            ["create", 3, "paragraph"],
            ["create", 4, "raw"], ["text", 4, "b "],
            ["create", 5, "paragraph"],
            ["create", 6, "raw"], ["text", 6, "c"],
            ["create", 7, "raw"], ["text", 7, " d"],
            ["append", 5, 6],
            ["append", 3, 4], ["append", 3, 5],
            ["append", 1, 2], ["append", 1, 3], ["append", 1, 7],
            ["props", 3, { "events": ["click"], "style": [{ "d": { "text": { "font_weight": 700 } } }] }],
            ["props", 5, { "events": ["click"], "style": [{ "d": { "text": { "font_style": "Italic" } } }] }],
        ]));

        let paragraph = Paragraph::of(&state, &state.nodes[&1], 0.);
        let runs: Vec<_> = paragraph
            .highlights
            .iter()
            .map(|(range, style)| {
                (
                    range.clone(),
                    style.font_weight.is_some(),
                    style.font_style.is_some(),
                )
            })
            .collect();

        assert_eq!(paragraph.text, "a b c d");
        assert_eq!(runs, [(2..4, true, false), (4..5, true, true)]);
        assert_eq!(paragraph.links, [(4..5, 5), (2..5, 3)]);
        assert!(linked(&state, &state.nodes[&1]));
        assert!(!linked(&state, &state.nodes[&5]));
    }
}
