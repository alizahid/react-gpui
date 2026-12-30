//! How a video is drawn: a box with its children in it, as a `<View>` is, and a picture under them.

use std::sync::Arc;

use react_gpui::{
    Node,
    gpui::{
        AbsoluteLength, AnyElement, App, Bounds, DevicePixels, InteractiveElement, Length,
        ObjectFit, ParentElement, Pixels, Position, RenderImage, Role, Size,
        StatefulInteractiveElement, Styled, Window, canvas, div, prelude::FluentBuilder,
    },
};

/// A picture, and how big what it is of is. It may be made smaller than that.
#[derive(Clone)]
pub struct Picture {
    pub image: Arc<RenderImage>,
    pub size: Size<DevicePixels>,
}

/// How the picture fills the box. The words are an `<Image>`'s.
pub fn fit(node: Node, cx: &App) -> ObjectFit {
    match node.prop("objectFit", cx).as_str() {
        Some("cover") => ObjectFit::Cover,
        Some("fill") => ObjectFit::Fill,
        Some("none") => ObjectFit::None,
        Some("scale-down") => ObjectFit::ScaleDown,
        _ => ObjectFit::Contain,
    }
}

pub fn poster(node: Node, window: &mut Window, cx: &mut App) -> Option<Picture> {
    let poster = node.prop("poster", cx);
    let image = node.image(poster.as_str()?, window, cx)?.ok()?;
    let size = image.size(0);

    Some(Picture { image, size })
}

/// `size` is that of the video, once it is known. `laid` is told where the box is.
pub fn draw(
    node: Node,
    picture: Option<Picture>,
    size: Option<Size<DevicePixels>>,
    laid: impl FnOnce(Bounds<Pixels>, &mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    let fit = fit(node, cx);
    // ponytail: the corners are those of the style itself, and not what `:hover` or an animation
    // makes of them. Ask the host for the style as it is painted when an app needs that.
    let mut probe = node.styled(div(), window, cx);
    let style = probe.style().clone();
    let rem = window.rem_size();
    let points = move |length: Option<AbsoluteLength>| {
        length.map_or(Pixels::ZERO, |length| length.to_pixels(rem))
    };
    let border = style.border_widths;
    let radii = style.corner_radii;
    let picture = canvas(laid, move |bounds, (), window, _| {
        let Some(Picture { image, size }) = picture else {
            return;
        };
        let radii = react_gpui::gpui::Corners {
            top_left: points(radii.top_left),
            top_right: points(radii.top_right),
            bottom_left: points(radii.bottom_left),
            bottom_right: points(radii.bottom_right),
        }
        .clamp_radii_for_quad_size(bounds.size);

        // One that is too big for the graphics card is not drawn, as an `<Image>` is not.
        let _ = window.paint_image(bounds, fit.get_bounds(bounds, size), radii, image, 0, false);
    })
    // Under the border, which is painted over what is in a box.
    .absolute()
    .top(-points(border.top))
    .right(-points(border.right))
    .bottom(-points(border.bottom))
    .left(-points(border.left));
    // Without a height it has that of the video at its width. An `<Image>` has its own width too,
    // which would have a row of a feed change its width as it loads.
    let free = matches!(style.size.height, None | Some(Length::Auto))
        && style.position != Some(Position::Absolute)
        && style.flex_grow.unwrap_or_default() == 0.;
    let shape = size.filter(|size| free && size.height.0 > 0);
    let element = div()
        .id(node.id())
        .role(Role::Video)
        .flex()
        .flex_col()
        .when_some(shape, |element, size| {
            element.aspect_ratio(size.width.0 as f32 / size.height.0 as f32)
        })
        .child(picture)
        .children(node.contents(window, cx));

    node.view(element, window, cx)
}
