//! CSS property names to GPUI style fields. `style.ts` holds the matching TypeScript types.

use gpui::{
    AbsoluteLength, AlignContent, AlignItems, BorderStyle, BoxShadow, CursorStyle, DefiniteLength,
    Display, FlexDirection, FlexWrap, FontStyle, FontWeight, Hsla, Length, Overflow, Position,
    StrikethroughStyle, StyleRefinement, TextAlign, TextOverflow, UnderlineStyle, Visibility,
    WhiteSpace, point, px, relative, rems, rgba,
};
use serde_json::Value as Json;

/// Shorthands apply first, so a longhand in the same style always wins.
pub fn specificity(property: &str) -> u8 {
    match property {
        "padding" | "margin" | "inset" | "borderWidth" | "borderRadius" | "gap" | "overflow"
        | "flex" => 0,
        "paddingInline" | "paddingBlock" | "marginInline" | "marginBlock" => 1,
        _ => 2,
    }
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
                inset: false,
            })
        })
        .collect()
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
        "opacity" => set!(number(v) => s.opacity),
        "boxShadow" => set!(shadows(v) => s.box_shadow),
        "cursor" => set!(cursor(v) => s.mouse_cursor),

        "color" => set!(color(v) => s.text.color),
        "fontFamily" => {
            set!(v.as_str().map(|family| gpui::SharedString::from(family.to_owned())) => s.text.font_family)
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
            _ => None,
        } => s.text.font_style),
        "lineHeight" => set!(definite(v) => s.text.line_height),
        "textAlign" => set!(match keyword {
            "left" => Some(TextAlign::Left),
            "center" => Some(TextAlign::Center),
            "right" => Some(TextAlign::Right),
            _ => None,
        } => s.text.text_align),
        "textDecorationLine" => {
            let color = s.text.underline.as_ref().and_then(|line| line.color);

            s.text.underline = (keyword == "underline").then(|| UnderlineStyle {
                thickness: px(1.),
                color,
                wavy: false,
            });
            s.text.strikethrough = (keyword == "line-through").then(|| StrikethroughStyle {
                thickness: px(1.),
                color,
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
        "whiteSpace" => set!(match keyword {
            "normal" => Some(WhiteSpace::Normal),
            "nowrap" => Some(WhiteSpace::Nowrap),
            _ => None,
        } => s.text.white_space),
        "textOverflow" => {
            s.text.text_overflow =
                (keyword == "ellipsis").then(|| TextOverflow::Truncate("…".into()))
        }
        "lineClamp" => set!(v.as_u64().map(|lines| lines as usize) => s.text.line_clamp),
        _ => {}
    }
}
