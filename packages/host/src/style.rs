//! A style, as `style.ts` sends it, is GPUI's own `StyleRefinement` in JSON, and serde reads it.
//! What is here is the little that serde cannot do: a background, whose fields GPUI keeps to
//! itself, and a style between two others for an animation.
//!
//! The TypeScript types come from GPUI's own schema of that type: `style.schema.json` in core,
//! which a test here keeps the same as what GPUI gives.

use gpui::{
    Background, ColorSpace, Hsla, Interpolate, Refineable, Rgba, StyleRefinement, checkerboard,
    linear_color_stop, linear_gradient, pattern_slash,
};
use serde_json::{Value as Json, json};

/// A style from its JSON. What GPUI cannot read of it is said so and left out.
pub fn parse(value: Json) -> StyleRefinement {
    read(value.clone()).unwrap_or_else(|_| {
        let mut style = StyleRefinement::default();

        mend(&mut style, &value, &|part| part);
        style
    })
}

/// Reads each part of a style alone, and gives the style those that GPUI can read. `within` puts
/// a part where it is in the style: a `line_clamp` is one of its `text`.
fn mend(style: &mut StyleRefinement, value: &Json, within: &dyn Fn(Json) -> Json) {
    let part = within(value.clone());

    match (read(part.clone()), value) {
        (Ok(part), _) => style.refine(&part),
        // What can be empty can go without a part. A grid's tracks cannot: they need all of theirs.
        (Err(_), Json::Object(fields)) if read(within(json!({}))).is_ok() => {
            for (name, field) in fields {
                mend(style, field, &|part| within(json!({ name: part })));
            }
        }
        (Err(error), _) => eprintln!("react-gpui: GPUI cannot read {part} of a style: {error}"),
    }
}

pub fn read(mut value: Json) -> serde_json::Result<StyleRefinement> {
    let background = value
        .as_object_mut()
        .and_then(|style| style.remove("background"));
    let mut style: StyleRefinement = serde_json::from_value(value)?;

    if let Some(background) = background.as_ref().and_then(self::background) {
        style.background = Some(background.into());
    }

    Ok(style)
}

/// A colour: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, which is what GPUI reads.
pub fn color(value: &Json) -> Option<Hsla> {
    serde_json::from_value(value.clone()).ok()
}

/// A colour is a solid background. The rest are GPUI's functions by name, with their arguments
/// in order, as `background.ts` writes them.
///
/// It is for a package too, whose element has a prop that is one of these: what a `<View>` does
/// with `background` in its style, for what is painted and has no style.
pub fn background(value: &Json) -> Option<Background> {
    let number = |value: &Json| value.as_f64().map(|number| number as f32);
    let stop = |value: &Json| Some(linear_color_stop(color(&value[0])?, number(&value[1])?));

    if let Some(arguments) = value.get("linear_gradient") {
        let space = match value["color_space"].as_str() {
            Some("oklab") => ColorSpace::Oklab,
            _ => ColorSpace::default(),
        };

        return Some(
            linear_gradient(
                number(&arguments[0])?,
                stop(&arguments[1])?,
                stop(&arguments[2])?,
            )
            .color_space(space),
        );
    }

    if let Some(arguments) = value.get("pattern_slash") {
        return Some(pattern_slash(
            color(&arguments[0])?,
            number(&arguments[1])?,
            number(&arguments[2])?,
        ));
    }

    if let Some(arguments) = value.get("checkerboard") {
        return Some(checkerboard(color(&arguments[0])?, number(&arguments[1])?));
    }

    color(value).map(Background::from)
}

/// A length as its number and its unit: `"50%"` has `%`.
fn measure(text: &str) -> Option<(f32, &str)> {
    // From the end: `6e-15px` has a letter in its number.
    let unit = text
        .trim_end_matches(|letter: char| letter.is_alphabetic() || letter == '%')
        .len();

    Some((text[..unit].trim().parse().ok()?, &text[unit..]))
}

/// The way from one style to another: a colour by its channels, a number or a length by itself,
/// and what holds those field by field. It is worked out once, so that a frame of an animation
/// has only its numbers to find. A field only one of them has is left out.
pub enum Between {
    Fields(Vec<(String, Between)>),
    Number(f32, f32),
    Color(Rgba, Rgba),
    /// Two lengths in the one unit.
    Length(f32, f32, String),
    /// What cannot be between two values, a keyword or lengths in two units.
    Either(Json, Json),
}

impl Between {
    pub fn new(from: &Json, to: &Json) -> Self {
        match (from, to) {
            (Json::Object(from), Json::Object(to)) => Self::Fields(
                from.iter()
                    .filter_map(|(name, start)| {
                        Some((name.clone(), Self::new(start, to.get(name)?)))
                    })
                    .collect(),
            ),
            (Json::Number(start), Json::Number(end)) => Self::Number(
                start.as_f64().unwrap_or(0.) as f32,
                end.as_f64().unwrap_or(0.) as f32,
            ),
            (Json::String(start), Json::String(end)) => {
                if let (Ok(start), Ok(end)) =
                    (Rgba::try_from(start.as_str()), Rgba::try_from(end.as_str()))
                {
                    return Self::Color(start, end);
                }

                match (measure(start), measure(end)) {
                    (Some((start, unit)), Some((end, other))) if unit == other => {
                        Self::Length(start, end, unit.to_owned())
                    }
                    _ => Self::Either(from.clone(), to.clone()),
                }
            }
            _ => Self::Either(from.clone(), to.clone()),
        }
    }

    /// What is at `phase` on the way, by GPUI's `Interpolate`. A spring goes past its ends, and
    /// so does a number; a colour stops at them. Where nothing is between, it is the one until
    /// halfway and then the other.
    pub fn at(&self, phase: f32) -> Json {
        match self {
            Self::Fields(fields) => Json::Object(
                fields
                    .iter()
                    .map(|(name, between)| (name.clone(), between.at(phase)))
                    .collect(),
            ),
            Self::Number(start, end) => json!(f32::interpolate(*start, *end, phase)),
            Self::Color(start, end) => {
                json!(Rgba::interpolate(*start, *end, phase.clamp(0., 1.)))
            }
            Self::Length(start, end, unit) => {
                json!(format!("{}{unit}", f32::interpolate(*start, *end, phase)))
            }
            Self::Either(start, _) if phase < 0.5 => start.clone(),
            Self::Either(_, end) => end.clone(),
        }
    }
}

/// One of an `animation`'s runs, or a `spring`, as `reconciler.ts` sends it, which sees to it
/// that both its ends name the same properties.
pub struct Motion {
    /// How it goes: how long it takes, or how stiff it is.
    pub how: Json,
    between: Between,
}

impl From<Json> for Motion {
    fn from(how: Json) -> Self {
        Self {
            between: Between::new(&how["from"], &how["to"]),
            how,
        }
    }
}

impl Motion {
    /// The style at `phase` on the way between its two ends.
    pub fn at(&self, phase: f32) -> StyleRefinement {
        // ponytail: a field that is a whole number, a line clamp or a grid's tracks, has nothing
        // between two values that GPUI can read, so a style with one goes from end to end whole.
        read(self.between.at(phase))
            .unwrap_or_else(|_| parse(self.how[if phase < 0.5 { "from" } else { "to" }].clone()))
    }
}

#[cfg(test)]
mod tests {
    use gpui::{AbsoluteLength, Fill, Length, px, relative, rems, rgb};

    use super::*;

    /// Run with `GENERATE=1` to write the file, which `bun run generate` in core does.
    #[test]
    fn the_schema_the_types_come_from_is_gpuis() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../core/style.schema.json");
        let schema = serde_json::to_value(schemars::schema_for!(StyleRefinement)).unwrap();

        if std::env::var_os("GENERATE").is_some() {
            std::fs::write(path, serde_json::to_string_pretty(&schema).unwrap() + "\n").unwrap();
        }

        let written: Json = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();

        assert!(
            written == schema,
            "GPUI's styles have changed: run `bun run generate` in packages/core"
        );
    }

    #[test]
    fn a_style_is_read_as_gpui_has_it() {
        let style = parse(json!({
            "size": { "width": "50%" },
            "padding": { "top": "8px" },
            "text": { "font_size": "1rem", "color": "#ff0000" },
            "background": "#00f",
            "opacity": 0.5,
        }));

        assert_eq!(style.size.width, Some(Length::Definite(relative(0.5))));
        assert_eq!(style.padding.top, Some(px(8.).into()));
        assert_eq!(style.padding.left, None);
        assert_eq!(style.text.font_size, Some(AbsoluteLength::Rems(rems(1.))));
        assert_eq!(style.text.color, Some(rgb(0xff0000).into()));
        assert_eq!(style.background, Some(Fill::from(rgb(0x0000ff))));
        assert_eq!(style.opacity, Some(0.5));
    }

    #[test]
    fn what_gpui_cannot_read_of_a_style_is_left_out_and_nothing_else() {
        let style = parse(json!({
            "background": "#0000ff",
            "opacity": "half",
            "grid_cols": { "min_size": "Zero", "repeat": 2.5 },
            "text": { "line_clamp": 2.5, "font_size": "20px" },
        }));

        assert_eq!(style.opacity, None);
        assert!(style.grid_cols.is_none() && style.text.line_clamp.is_none());
        assert_eq!(style.background, Some(Fill::from(rgb(0x0000ff))));
        assert_eq!(style.text.font_size, Some(px(20.).into()));
    }

    #[test]
    fn a_background_is_made_by_gpuis_own_functions() {
        let red = Hsla::from(rgb(0xff0000));
        let blue = Hsla::from(rgb(0x0000ff));
        let made = |value: Json| parse(json!({ "background": value })).background;

        assert_eq!(
            made(json!({
                "linear_gradient": [90, ["#ff0000", 0], ["#0000ff", 1]],
                "color_space": "oklab",
            })),
            Some(Fill::from(
                linear_gradient(90., linear_color_stop(red, 0.), linear_color_stop(blue, 1.))
                    .color_space(ColorSpace::Oklab)
            ))
        );
        assert_eq!(
            made(json!({ "pattern_slash": ["#ff0000", 2, 8] })),
            Some(Fill::from(pattern_slash(red, 2., 8.)))
        );
        assert_eq!(
            made(json!({ "checkerboard": ["#0000ff", 8] })),
            Some(Fill::from(checkerboard(blue, 8.)))
        );
        assert_eq!(made(json!("red")), None);
    }

    #[test]
    fn a_style_between_two_is_mixed_field_by_field() {
        let mix = |from: &Json, to: &Json, phase| Between::new(from, to).at(phase);

        assert_eq!(
            mix(
                &json!({ "opacity": 0, "size": { "width": "10%", "height": "4px" } }),
                &json!({ "opacity": 1, "size": { "width": "30%" }, "flex_grow": 1 }),
                0.5
            ),
            json!({ "opacity": 0.5, "size": { "width": "20%" } })
        );
        // What JavaScript has of a sine that should be nothing.
        assert_eq!(mix(&json!("1e-7px"), &json!("100px"), 0.25), json!("25px"));
        // Past its end, as a spring goes.
        assert_eq!(mix(&json!("10px"), &json!("20px"), 1.5), json!("25px"));
        // A colour is four channels, and stops at its ends.
        assert_eq!(
            mix(&json!("#ff0000"), &json!("#0000ff"), 0.5),
            json!("#800080ff")
        );
        assert_eq!(
            mix(&json!("#ff0000"), &json!("#0000ff"), 2.),
            json!("#0000ffff")
        );
        // What nothing is between changes halfway.
        assert_eq!(mix(&json!("Flex"), &json!("Block"), 0.4), json!("Flex"));
        assert_eq!(mix(&json!("10px"), &json!("50%"), 0.6), json!("50%"));
    }
}
