//! CSS property names to GPUI style fields. `style.ts` holds the matching TypeScript types.

use std::{ops::Range, sync::Arc};

use gpui::{
    AbsoluteLength, AlignContent, AlignItems, Background, BorderStyle, BoxShadow, ColorSpace,
    CursorStyle, DefiniteLength, Display, FlexDirection, FlexWrap, FontFallbacks, FontFeatures,
    FontStyle, FontWeight, GridPlacement, GridTemplate, GridTemplateMinSize, Hsla, Interpolate,
    Length, Overflow, Position, Rgba, StrikethroughStyle, StyleRefinement, TextAlign, TextOverflow,
    UnderlineStyle, Visibility, WhiteSpace, checkerboard, linear_color_stop, linear_gradient,
    pattern_slash, point, px, relative, rems, rgba,
};
use serde_json::{Value as Json, json};

/// The order declarations apply in, whatever order they were written in. Shorthands go first, so
/// a longhand in the same style always wins. So do `textDecorationLine` and `textOverflow`, which
/// create the value that their sibling properties then adjust.
pub fn specificity(property: &str) -> u8 {
    match property {
        "padding" | "margin" | "inset" | "borderWidth" | "borderRadius" | "gap" | "overflow"
        | "flex" | "gridColumn" | "gridRow" => 0,
        "paddingInline" | "paddingBlock" | "marginInline" | "marginBlock"
        | "textDecorationLine" | "textOverflow" => 1,
        // GPUI has one fill per element, so an image replaces the colour.
        "backgroundImage" => 3,
        _ => 2,
    }
}

/// Properties that only adjust a value another property creates. A `:hover` style that sets one
/// of them needs the base style's values to adjust, so `view.rs` applies those first.
pub fn adjusts(property: &str) -> bool {
    property.starts_with("textDecoration") || property.starts_with("textOverflow")
}

fn absolute(value: &Json) -> Option<AbsoluteLength> {
    match value {
        Json::Number(number) => Some(px(number.as_f64()? as f32).into()),
        Json::String(text) => match text.strip_suffix("rem") {
            Some(number) => Some(rems(number.trim().parse().ok()?).into()),
            None => Some(px(text.strip_suffix("px")?.trim().parse().ok()?).into()),
        },
        _ => None,
    }
}

fn definite(value: &Json) -> Option<DefiniteLength> {
    match value.as_str().and_then(|text| text.strip_suffix('%')) {
        Some(percent) => Some(relative(percent.trim().parse::<f32>().ok()? / 100.)),
        None => absolute(value).map(Into::into),
    }
}

fn length(value: &Json) -> Option<Length> {
    match value.as_str() {
        Some("auto") => Some(Length::Auto),
        _ => definite(value).map(Into::into),
    }
}

/// Colours arrive as 0xRRGGBBAA; `colors.ts` parses the CSS syntax.
pub fn color(value: &Json) -> Option<Hsla> {
    Some(rgba(value.as_u64()? as u32).into())
}

fn number(value: &Json) -> Option<f32> {
    value.as_f64().map(|number| number as f32)
}

fn align(value: &Json) -> Option<AlignItems> {
    Some(match value.as_str()? {
        "flex-start" => AlignItems::FlexStart,
        "flex-end" => AlignItems::FlexEnd,
        "start" => AlignItems::Start,
        "end" => AlignItems::End,
        "center" => AlignItems::Center,
        "baseline" => AlignItems::Baseline,
        "stretch" => AlignItems::Stretch,
        _ => return None,
    })
}

fn distribute(value: &Json) -> Option<AlignContent> {
    Some(match value.as_str()? {
        "flex-start" => AlignContent::FlexStart,
        "flex-end" => AlignContent::FlexEnd,
        "start" => AlignContent::Start,
        "end" => AlignContent::End,
        "center" => AlignContent::Center,
        "stretch" => AlignContent::Stretch,
        "space-between" => AlignContent::SpaceBetween,
        "space-around" => AlignContent::SpaceAround,
        "space-evenly" => AlignContent::SpaceEvenly,
        _ => return None,
    })
}

fn overflow(value: &Json) -> Option<Overflow> {
    Some(match value.as_str()? {
        "visible" => Overflow::Visible,
        "hidden" => Overflow::Hidden,
        "clip" => Overflow::Clip,
        "scroll" => Overflow::Scroll,
        _ => return None,
    })
}

fn cursor(value: &Json) -> Option<CursorStyle> {
    Some(match value.as_str()? {
        "default" => CursorStyle::Arrow,
        "pointer" => CursorStyle::PointingHand,
        "text" => CursorStyle::IBeam,
        "vertical-text" => CursorStyle::IBeamCursorForVerticalLayout,
        "crosshair" => CursorStyle::Crosshair,
        "grab" => CursorStyle::OpenHand,
        "grabbing" => CursorStyle::ClosedHand,
        "not-allowed" => CursorStyle::OperationNotAllowed,
        "copy" => CursorStyle::DragCopy,
        "alias" => CursorStyle::DragLink,
        "context-menu" => CursorStyle::ContextualMenu,
        "col-resize" => CursorStyle::ResizeColumn,
        "row-resize" => CursorStyle::ResizeRow,
        "ew-resize" => CursorStyle::ResizeLeftRight,
        "ns-resize" => CursorStyle::ResizeUpDown,
        "nesw-resize" => CursorStyle::ResizeUpRightDownLeft,
        "nwse-resize" => CursorStyle::ResizeUpLeftDownRight,
        "n-resize" => CursorStyle::ResizeUp,
        "s-resize" => CursorStyle::ResizeDown,
        "e-resize" => CursorStyle::ResizeRight,
        "w-resize" => CursorStyle::ResizeLeft,
        _ => return None,
    })
}

fn shadows(value: &Json) -> Option<Vec<BoxShadow>> {
    let field = |shadow: &Json, name: &str| px(shadow[name].as_f64().unwrap_or(0.) as f32);

    value
        .as_array()?
        .iter()
        .map(|shadow| {
            Some(BoxShadow {
                color: color(&shadow["color"])?,
                offset: point(field(shadow, "offsetX"), field(shadow, "offsetY")),
                blur_radius: field(shadow, "blur"),
                spread_radius: field(shadow, "spread"),
                inset: shadow["inset"].as_bool().unwrap_or(false),
            })
        })
        .collect()
}

/// A gradient or a pattern. `style.ts` has already parsed its colours.
fn background(value: &Json) -> Option<Background> {
    let number = |name: &str, default: f32| value[name].as_f64().map_or(default, |n| n as f32);

    Some(match value["type"].as_str()? {
        "linear-gradient" => linear_gradient(
            number("angle", 180.),
            linear_color_stop(color(&value["colors"][0])?, number("from", 0.)),
            linear_color_stop(color(&value["colors"][1])?, number("to", 1.)),
        )
        .color_space(match value["colorSpace"].as_str() {
            Some("oklab") => ColorSpace::Oklab,
            _ => ColorSpace::Srgb,
        }),
        "slash" => pattern_slash(
            color(&value["color"])?,
            number("width", 2.),
            number("interval", 8.),
        ),
        "checkerboard" => checkerboard(color(&value["color"])?, number("size", 8.)),
        _ => return None,
    })
}

/// A number of equal tracks, or the CSS that means the same: `repeat(3, minmax(0, 1fr))`.
fn template(value: &Json) -> Option<GridTemplate> {
    let equal = |repeat: u64, min_size| {
        Some(GridTemplate {
            repeat: u16::try_from(repeat).ok()?,
            min_size,
        })
    };

    if let Some(repeat) = value.as_u64() {
        return equal(repeat, GridTemplateMinSize::Zero);
    }

    let css = value.as_str()?.replace(' ', "");
    let (repeat, track) = css
        .strip_prefix("repeat(")?
        .strip_suffix(')')?
        .split_once(',')?;

    equal(
        repeat.parse().ok()?,
        match track {
            "minmax(0,1fr)" => GridTemplateMinSize::Zero,
            "minmax(min-content,1fr)" => GridTemplateMinSize::MinContent,
            "minmax(max-content,1fr)" => GridTemplateMinSize::MaxContent,
            _ => return None,
        },
    )
}

/// A grid line: a line number, `span 2` or `auto`.
fn placement(value: &Json) -> Option<GridPlacement> {
    if let Some(line) = value.as_i64() {
        return Some(GridPlacement::Line(i16::try_from(line).ok()?));
    }

    let text = value.as_str()?.trim();

    Some(match text.strip_prefix("span") {
        Some(span) => GridPlacement::Span(span.trim().parse().ok()?),
        None if text == "auto" => GridPlacement::Auto,
        None => GridPlacement::Line(text.parse().ok()?),
    })
}

/// `gridColumn` and `gridRow`: `start / end`, or a start alone, which leaves the end `auto`.
fn placements(value: &Json) -> Option<Range<GridPlacement>> {
    let Some((start, end)) = value.as_str().and_then(|text| text.split_once('/')) else {
        return Some(placement(value)?..GridPlacement::Auto);
    };

    Some(placement(&start.into())?..placement(&end.into())?)
}

/// A length as its number and its unit: `12` has none, `"50%"` has `%`.
fn measure(value: &Json) -> Option<(f32, &str)> {
    match value {
        Json::Number(number) => Some((number.as_f64()? as f32, "")),
        Json::String(text) => {
            let unit = text.find(|letter: char| letter.is_alphabetic() || letter == '%')?;

            Some((text[..unit].trim().parse().ok()?, &text[unit..]))
        }
        _ => None,
    }
}

/// What a property is at `phase` on its way from one value to another, by GPUI's `Interpolate`:
/// a colour by its channels, a number or a length by itself. A spring goes past its ends, and
/// so does a number; a colour stops at them. What cannot be between two values, a keyword or
/// lengths in two units, is the one until halfway and then the other.
pub fn mix(property: &str, from: &Json, to: &Json, phase: f32) -> Json {
    let colored = property == "color" || property.ends_with("Color");

    if let (true, Some(start), Some(end)) = (colored, from.as_u64(), to.as_u64()) {
        let mixed = Rgba::interpolate(rgba(start as u32), rgba(end as u32), phase.clamp(0., 1.));
        let byte = |channel: f32| (channel.clamp(0., 1.) * 255.).round() as u32;

        return json!(
            byte(mixed.r) << 24 | byte(mixed.g) << 16 | byte(mixed.b) << 8 | byte(mixed.a)
        );
    }

    match (measure(from), measure(to)) {
        (Some((start, unit)), Some((end, other))) if unit == other && !colored => {
            let value = f32::interpolate(start, end, phase);

            if unit.is_empty() {
                json!(value)
            } else {
                json!(format!("{value}{unit}"))
            }
        }
        _ if phase < 0.5 => from.clone(),
        _ => to.clone(),
    }
}

/// Sets each listed field to the value, if the value parsed.
macro_rules! set {
    ($value:expr => $($field:expr),+) => {
        if let Some(value) = $value {
            $($field = Some(value.clone());)+
        }
    };
}

/// Applies one declaration. Unknown properties and unparseable values are ignored; the
/// TypeScript types are what keeps them out.
pub fn apply(s: &mut StyleRefinement, property: &str, v: &Json) {
    let keyword = v.as_str().unwrap_or_default();

    match property {
        "display" => set!(match keyword {
            "flex" => Some(Display::Flex),
            "grid" => Some(Display::Grid),
            "block" => Some(Display::Block),
            "none" => Some(Display::None),
            _ => None,
        } => s.display),
        "position" => set!(match keyword {
            "relative" => Some(Position::Relative),
            "absolute" => Some(Position::Absolute),
            _ => None,
        } => s.position),
        "visibility" => set!(match keyword {
            "visible" => Some(Visibility::Visible),
            "hidden" => Some(Visibility::Hidden),
            _ => None,
        } => s.visibility),
        "inset" => set!(length(v) => s.inset.top, s.inset.right, s.inset.bottom, s.inset.left),
        "top" => set!(length(v) => s.inset.top),
        "right" => set!(length(v) => s.inset.right),
        "bottom" => set!(length(v) => s.inset.bottom),
        "left" => set!(length(v) => s.inset.left),
        "overflow" => set!(overflow(v) => s.overflow.x, s.overflow.y),
        "overflowX" => set!(overflow(v) => s.overflow.x),
        "overflowY" => set!(overflow(v) => s.overflow.y),
        "scrollbarWidth" => set!(absolute(v) => s.scrollbar_width),

        "gridTemplateColumns" => set!(template(v) => s.grid_cols),
        "gridTemplateRows" => set!(template(v) => s.grid_rows),
        "gridColumn" => {
            if let Some(lines) = placements(v) {
                s.grid_location_mut().column = lines;
            }
        }
        "gridRow" => {
            if let Some(lines) = placements(v) {
                s.grid_location_mut().row = lines;
            }
        }
        "gridColumnStart" => {
            if let Some(line) = placement(v) {
                s.grid_location_mut().column.start = line;
            }
        }
        "gridColumnEnd" => {
            if let Some(line) = placement(v) {
                s.grid_location_mut().column.end = line;
            }
        }
        "gridRowStart" => {
            if let Some(line) = placement(v) {
                s.grid_location_mut().row.start = line;
            }
        }
        "gridRowEnd" => {
            if let Some(line) = placement(v) {
                s.grid_location_mut().row.end = line;
            }
        }

        "flex" => {
            set!(number(v) => s.flex_grow);
            s.flex_shrink = Some(1.);
            s.flex_basis = Some(relative(0.).into());
        }
        "flexDirection" => set!(match keyword {
            "row" => Some(FlexDirection::Row),
            "column" => Some(FlexDirection::Column),
            "row-reverse" => Some(FlexDirection::RowReverse),
            "column-reverse" => Some(FlexDirection::ColumnReverse),
            _ => None,
        } => s.flex_direction),
        "flexWrap" => set!(match keyword {
            "nowrap" => Some(FlexWrap::NoWrap),
            "wrap" => Some(FlexWrap::Wrap),
            "wrap-reverse" => Some(FlexWrap::WrapReverse),
            _ => None,
        } => s.flex_wrap),
        "flexGrow" => set!(number(v) => s.flex_grow),
        "flexShrink" => set!(number(v) => s.flex_shrink),
        "flexBasis" => set!(length(v) => s.flex_basis),
        "alignItems" => set!(align(v) => s.align_items),
        "alignSelf" => set!(align(v) => s.align_self),
        "alignContent" => set!(distribute(v) => s.align_content),
        "justifyContent" => set!(distribute(v) => s.justify_content),
        "gap" => set!(definite(v) => s.gap.width, s.gap.height),
        "rowGap" => set!(definite(v) => s.gap.height),
        "columnGap" => set!(definite(v) => s.gap.width),

        "width" => set!(length(v) => s.size.width),
        "height" => set!(length(v) => s.size.height),
        "minWidth" => set!(length(v) => s.min_size.width),
        "minHeight" => set!(length(v) => s.min_size.height),
        "maxWidth" => set!(length(v) => s.max_size.width),
        "maxHeight" => set!(length(v) => s.max_size.height),
        "aspectRatio" => set!(number(v) => s.aspect_ratio),

        "margin" => set!(length(v) => s.margin.top, s.margin.right, s.margin.bottom, s.margin.left),
        "marginInline" => set!(length(v) => s.margin.left, s.margin.right),
        "marginBlock" => set!(length(v) => s.margin.top, s.margin.bottom),
        "marginTop" => set!(length(v) => s.margin.top),
        "marginRight" => set!(length(v) => s.margin.right),
        "marginBottom" => set!(length(v) => s.margin.bottom),
        "marginLeft" => set!(length(v) => s.margin.left),
        "padding" => {
            set!(definite(v) => s.padding.top, s.padding.right, s.padding.bottom, s.padding.left)
        }
        "paddingInline" => set!(definite(v) => s.padding.left, s.padding.right),
        "paddingBlock" => set!(definite(v) => s.padding.top, s.padding.bottom),
        "paddingTop" => set!(definite(v) => s.padding.top),
        "paddingRight" => set!(definite(v) => s.padding.right),
        "paddingBottom" => set!(definite(v) => s.padding.bottom),
        "paddingLeft" => set!(definite(v) => s.padding.left),

        "borderWidth" => {
            let b = &mut s.border_widths;
            set!(absolute(v) => b.top, b.right, b.bottom, b.left)
        }
        "borderTopWidth" => set!(absolute(v) => s.border_widths.top),
        "borderRightWidth" => set!(absolute(v) => s.border_widths.right),
        "borderBottomWidth" => set!(absolute(v) => s.border_widths.bottom),
        "borderLeftWidth" => set!(absolute(v) => s.border_widths.left),
        "borderColor" => set!(color(v) => s.border_color),
        "borderStyle" => set!(match keyword {
            "solid" => Some(BorderStyle::Solid),
            "dashed" => Some(BorderStyle::Dashed),
            _ => None,
        } => s.border_style),
        "borderRadius" => {
            let r = &mut s.corner_radii;
            set!(absolute(v) => r.top_left, r.top_right, r.bottom_right, r.bottom_left)
        }
        "borderTopLeftRadius" => set!(absolute(v) => s.corner_radii.top_left),
        "borderTopRightRadius" => set!(absolute(v) => s.corner_radii.top_right),
        "borderBottomRightRadius" => set!(absolute(v) => s.corner_radii.bottom_right),
        "borderBottomLeftRadius" => set!(absolute(v) => s.corner_radii.bottom_left),

        "backgroundColor" => set!(color(v).map(gpui::Fill::from) => s.background),
        "backgroundImage" => set!(background(v).map(gpui::Fill::from) => s.background),
        "opacity" => set!(number(v) => s.opacity),
        "boxShadow" => set!(shadows(v) => s.box_shadow),
        "cursor" => set!(cursor(v) => s.mouse_cursor),

        "color" => set!(color(v) => s.text.color),
        // A list: the family, then the fonts to fall back on for glyphs it lacks.
        "fontFamily" => {
            let mut families = v
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Json::as_str)
                .map(str::to_owned);

            if let Some(family) = families.next() {
                s.text.font_family = Some(family.into());
                s.text.font_fallbacks = Some(FontFallbacks::from_fonts(families.collect()));
            }
        }
        // A list of `[tag, value]` pairs.
        "fontFeatureSettings" => {
            let features = v.as_array().into_iter().flatten().filter_map(|feature| {
                Some((feature[0].as_str()?.to_owned(), feature[1].as_u64()? as u32))
            });

            s.text.font_features = Some(FontFeatures(Arc::new(features.collect())));
        }
        "fontSize" => set!(absolute(v) => s.text.font_size),
        "fontWeight" => set!(match keyword {
            "normal" => Some(FontWeight::NORMAL),
            "bold" => Some(FontWeight::BOLD),
            _ => number(v).map(FontWeight),
        } => s.text.font_weight),
        "fontStyle" => set!(match keyword {
            "normal" => Some(FontStyle::Normal),
            "italic" => Some(FontStyle::Italic),
            "oblique" => Some(FontStyle::Oblique),
            _ => None,
        } => s.text.font_style),
        "lineHeight" => set!(definite(v) => s.text.line_height),
        "textAlign" => set!(match keyword {
            "left" => Some(TextAlign::Left),
            "center" => Some(TextAlign::Center),
            "right" => Some(TextAlign::Right),
            _ => None,
        } => s.text.text_align),
        // Applies before the other textDecoration properties, which adjust the line it draws.
        "textDecorationLine" => {
            s.text.underline = (keyword == "underline").then(|| UnderlineStyle {
                thickness: px(1.),
                ..Default::default()
            });
            s.text.strikethrough = (keyword == "line-through").then(|| StrikethroughStyle {
                thickness: px(1.),
                ..Default::default()
            });
        }
        "textDecorationColor" => {
            if let Some(line) = &mut s.text.underline {
                line.color = color(v);
            }
            if let Some(line) = &mut s.text.strikethrough {
                line.color = color(v);
            }
        }
        "textDecorationStyle" => {
            if let Some(line) = &mut s.text.underline {
                line.wavy = keyword == "wavy";
            }
        }
        "textDecorationThickness" => {
            if let Some(thickness) = number(v).map(px) {
                if let Some(line) = &mut s.text.underline {
                    line.thickness = thickness;
                }
                if let Some(line) = &mut s.text.strikethrough {
                    line.thickness = thickness;
                }
            }
        }
        "whiteSpace" => set!(match keyword {
            "normal" => Some(WhiteSpace::Normal),
            "nowrap" => Some(WhiteSpace::Nowrap),
            _ => None,
        } => s.text.white_space),
        // `clip`, `ellipsis`, or the text to show where the line is cut.
        "textOverflow" => {
            s.text.text_overflow = match keyword {
                "" | "clip" => None,
                "ellipsis" => Some(TextOverflow::Truncate("…".into())),
                text => Some(TextOverflow::Truncate(text.to_owned().into())),
            }
        }
        "textOverflowPosition" => {
            s.text.text_overflow = s.text.text_overflow.take().map(|overflow| {
                let (TextOverflow::Truncate(text)
                | TextOverflow::TruncateStart(text)
                | TextOverflow::TruncateMiddle(text)) = overflow;

                match keyword {
                    "start" => TextOverflow::TruncateStart(text),
                    "middle" => TextOverflow::TruncateMiddle(text),
                    _ => TextOverflow::Truncate(text),
                }
            })
        }
        "lineClamp" => set!(v.as_u64().map(|lines| lines as usize) => s.text.line_clamp),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_between_two_is_mixed_as_what_it_is() {
        assert_eq!(mix("opacity", &json!(0), &json!(1), 0.25), json!(0.25));
        // Past its end, as a spring goes.
        assert_eq!(mix("width", &json!(10), &json!(20), 1.5), json!(25.0));
        assert_eq!(
            mix("width", &json!("10%"), &json!("30%"), 0.5),
            json!("20%")
        );
        // A colour is four channels and not one number, and stops at its ends.
        assert_eq!(
            mix(
                "backgroundColor",
                &json!(0xff0000ffu32),
                &json!(0x0000ffffu32),
                0.5
            ),
            json!(0x800080ffu32)
        );
        assert_eq!(
            mix("color", &json!(0x000000ffu32), &json!(0xffffffffu32), 2.),
            json!(0xffffffffu32)
        );
        // What nothing is between.
        assert_eq!(mix("width", &json!(10), &json!("50%"), 0.4), json!(10));
        assert_eq!(
            mix("display", &json!("flex"), &json!("none"), 0.6),
            json!("none")
        );
    }

    /// Applies declarations the way `tree.rs` orders them.
    fn style(declarations: &[(&str, Json)]) -> StyleRefinement {
        let mut declarations = declarations.to_vec();
        let mut style = StyleRefinement::default();

        declarations.sort_by_key(|(property, _)| specificity(property));

        for (property, value) in &declarations {
            apply(&mut style, property, value);
        }

        style
    }

    #[test]
    fn decoration_does_not_depend_on_the_order_written() {
        let underline = style(&[
            ("textDecorationColor", json!(0xff0000ffu32)),
            ("textDecorationStyle", json!("wavy")),
            ("textDecorationThickness", json!(3)),
            ("textDecorationLine", json!("underline")),
        ])
        .text
        .underline
        .unwrap();

        assert_eq!(underline.color, color(&json!(0xff0000ffu32)));
        assert_eq!(underline.thickness, px(3.));
        assert!(underline.wavy);
    }

    #[test]
    fn truncation_keeps_its_text_when_moved() {
        let overflow = style(&[
            ("textOverflowPosition", json!("middle")),
            ("textOverflow", json!(" [more]")),
        ])
        .text
        .text_overflow;

        assert_eq!(
            overflow,
            Some(TextOverflow::TruncateMiddle(" [more]".into()))
        );
        assert_eq!(
            style(&[("textOverflow", json!("clip"))]).text.text_overflow,
            None
        );
    }

    #[test]
    fn grid_values_parse() {
        let tracks = |value| template(&value).map(|template| (template.repeat, template.min_size));

        assert_eq!(tracks(json!(3)), Some((3, GridTemplateMinSize::Zero)));
        assert_eq!(
            tracks(json!("repeat(2, minmax(min-content, 1fr))")),
            Some((2, GridTemplateMinSize::MinContent))
        );
        assert_eq!(tracks(json!("1fr 2fr")), None);

        assert_eq!(
            placements(&json!("1 / -1")),
            Some(GridPlacement::Line(1)..GridPlacement::Line(-1))
        );
        assert_eq!(
            placements(&json!("span 2")),
            Some(GridPlacement::Span(2)..GridPlacement::Auto)
        );
        assert_eq!(
            placements(&json!(2)),
            Some(GridPlacement::Line(2)..GridPlacement::Auto)
        );
        assert_eq!(placements(&json!("nope")), None);

        let mut longhand = style(&[("gridColumnEnd", json!(4)), ("gridColumn", json!("span 2"))]);

        assert_eq!(
            longhand.grid_location_mut().column,
            GridPlacement::Span(2)..GridPlacement::Line(4)
        );
    }
}
