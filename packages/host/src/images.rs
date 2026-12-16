//! The images `<Image>` shows. GPUI's own keeps every image it has ever decoded, at four bytes a
//! pixel, so an app that goes through many grows without end. This one keeps what an `<Image>`
//! in the tree is showing, and of the rest only the last used, up to [`SPARE`].

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use gpui::{
    App, Asset, AssetLogger, DevicePixels, Global, ImageAssetLoader, ImageCacheError, RenderImage,
    Resource, Size, Window,
};
use image::Frame;

/// What is decoded: a file or URL, and the most pixels its longer side is to have, which is an
/// `<Image>`'s `maxPixelSize`.
pub type Key = (Resource, Option<u32>);

/// The decoded image, and the size the file has.
pub type Decoded = Result<(Arc<RenderImage>, Size<DevicePixels>), ImageCacheError>;

/// GPUI's way of loading an image, and then made as small as asked.
struct Decode;

impl Asset for Decode {
    type Source = Key;
    type Output = Decoded;

    fn load((source, most): Key, cx: &mut App) -> impl Future<Output = Decoded> + Send + 'static {
        let full = AssetLogger::<ImageAssetLoader>::load(source, cx);

        async move {
            let full = full.await?;
            let size = full.size(0);

            Ok((
                most.and_then(|most| shrunk(&full, most)).unwrap_or(full),
                size,
            ))
        }
    }
}

/// The image with its longer side brought down to `most`, or nothing if it is left as it is: it
/// is no bigger, or it moves.
fn shrunk(image: &RenderImage, most: u32) -> Option<Arc<RenderImage>> {
    if image.frame_count() != 1 {
        return None;
    }

    let size = image.size(0);
    let (width, height) = (size.width.0 as u32, size.height.0 as u32);
    let (to_width, to_height) = within(width, height, most)?;
    let pixels =
        image::ImageBuffer::<image::Rgba<u8>, _>::from_raw(width, height, image.as_bytes(0)?)?;
    let small = image::imageops::thumbnail(&pixels, to_width, to_height);

    Some(Arc::new(RenderImage::new(vec![Frame::new(small)])))
}

/// The same shape with its longer side `most`, if it is longer than that now.
fn within(width: u32, height: u32, most: u32) -> Option<(u32, u32)> {
    let longer = width.max(height);
    let scaled = |side: u32| {
        ((u64::from(side) * u64::from(most) + u64::from(longer) / 2) / u64::from(longer)).max(1)
            as u32
    };

    (longer > most).then(|| (scaled(width), scaled(height)))
}

/// How many bytes of decoded images are kept that nothing shows, for when one is shown again.
/// ponytail: one size for every app. A setting, if that proves too little or too much.
const SPARE: usize = 128 * 1024 * 1024;

/// What has been decoded and not dropped, and when each was last used.
#[derive(Default)]
struct Images {
    used: HashMap<Key, u64>,
    /// Counts loads, to tell which image was used last.
    clock: u64,
}

impl Global for Images {}

/// The image, once it is there. The view that asked is painted again when it is.
pub fn load(key: &Key, window: &mut Window, cx: &mut App) -> Option<Decoded> {
    let images = cx.default_global::<Images>();

    images.clock += 1;

    let now = images.clock;

    images.used.insert(key.clone(), now);
    window.use_asset::<Decode>(key, cx)
}

/// Drops images nothing shows, the longest unused first, until the rest of those fit.
pub fn trim(shown: &HashSet<Key>, cx: &mut App) {
    let unshown: Vec<_> = cx
        .default_global::<Images>()
        .used
        .iter()
        .filter(|(key, _)| !shown.contains(key))
        .map(|(key, &used)| (key.clone(), used))
        .collect();
    let spare = unshown
        .into_iter()
        .map(|(key, used)| (used, bytes(&key, cx), key))
        .collect();

    for key in over(spare, SPARE) {
        remove(&key, cx);
    }
}

/// Drops everything, so that an image that changed on disk is read again.
pub fn clear(cx: &mut App) {
    let keys: Vec<_> = cx.default_global::<Images>().used.keys().cloned().collect();

    for key in keys {
        remove(&key, cx);
    }
}

fn remove(key: &Key, cx: &mut App) {
    cx.default_global::<Images>().used.remove(key);

    if let Some(Ok((image, _))) = cx.fetch_asset::<Decode>(key) {
        cx.drop_image(image, None);
    }

    cx.remove_asset::<Decode>(key);
}

/// What a decoded image takes. One still loading takes nothing yet.
fn bytes(key: &Key, cx: &mut App) -> usize {
    let Some(Ok((image, _))) = cx.fetch_asset::<Decode>(key) else {
        return 0;
    };

    (0..image.frame_count())
        .filter_map(|frame| image.as_bytes(frame))
        .map(<[u8]>::len)
        .sum()
}

/// Of images as (last used, bytes, key), those that go for the rest to fit in `room`.
fn over<T>(mut images: Vec<(u64, usize, T)>, room: usize) -> Vec<T> {
    images.sort_by_key(|&(used, ..)| std::cmp::Reverse(used));

    let mut total = 0;

    images
        .into_iter()
        .filter_map(|(_, bytes, key)| {
            total += bytes;
            (total > room).then_some(key)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_longest_unused_images_go_until_the_rest_fit() {
        let images = || vec![(1, 4, "old"), (3, 4, "new"), (2, 4, "middle")];

        assert_eq!(over(images(), 12), Vec::<&str>::new());
        assert_eq!(over(images(), 11), ["old"]);
        assert_eq!(over(images(), 4), ["middle", "old"]);
    }

    #[test]
    fn an_image_is_brought_down_to_its_longer_side_and_never_up() {
        assert_eq!(within(3000, 2000, 320), Some((320, 213)));
        assert_eq!(within(2000, 3000, 320), Some((213, 320)));
        assert_eq!(within(300, 200, 320), None);
        assert_eq!(within(4000, 1, 100), Some((100, 1)));
    }
}
