//! What the photo browser needs of the system: listing files and folders, a set of test
//! images, and the memory the app holds.

use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
};

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
use react_gpui::{
    Context, Json, Module, Reply,
    gpui::{self, App, AppContext},
    json,
};

const EXTENSIONS: [&str; 9] = [
    "bmp", "gif", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp",
];

/// One of each shape the masonry is to show.
const SHAPES: [(u32, u32); 8] = [
    (400, 300),
    (300, 400),
    (400, 400),
    (480, 270),
    (270, 480),
    (400, 250),
    (320, 420),
    (420, 320),
];

struct Photos {
    data: PathBuf,
}

/// Adds the images at `path` to `found`: itself, or what is under it. Links to folders are not
/// followed, so a loop of them ends.
fn walk(path: &Path, listed: bool, found: &mut Vec<Json>) {
    let Ok(kind) = fs::symlink_metadata(path) else {
        return;
    };

    if kind.is_dir() {
        let Ok(entries) = fs::read_dir(path) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();

        entries.sort();

        for entry in entries {
            let hidden = entry
                .file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with('.'));

            if !hidden {
                walk(&entry, true, found);
            }
        }

        return;
    }

    let extension = path
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    // A file that was asked for by name is taken whatever it is called.
    if listed && !EXTENSIONS.contains(&extension.as_str()) {
        return;
    }

    // Reads the header alone. A file that is not what it says has no size.
    let (width, height) = image::image_dimensions(path).unwrap_or((0, 0));

    found.push(json!({
        "path": path.to_string_lossy(),
        "bytes": fs::metadata(path).map_or(0, |data| data.len()),
        "width": width,
        "height": height,
    }));
}

/// A gradient with stripes and a frame, so that crops, scaling and order show.
fn picture(width: u32, height: u32, seed: u32) -> DynamicImage {
    let hue = seed * 47 % 256;

    DynamicImage::ImageRgba8(RgbaImage::from_fn(width, height, |x, y| {
        let edge = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
        let stripe = (x + y) / 24 % 2 == seed % 2;
        let red = (hue + 200 * x / width) % 256;
        let green = (hue * 3 + 200 * y / height) % 256;
        let blue = if stripe { 220 } else { 90 };

        if edge {
            Rgba([255, 255, 255, 255])
        } else {
            Rgba([red as u8, green as u8, blue, 255])
        }
    }))
}

fn encode(picture: &DynamicImage, format: ImageFormat) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    // JPEG has no alpha.
    let flat;
    let picture = if format == ImageFormat::Jpeg {
        flat = DynamicImage::ImageRgb8(picture.to_rgb8());
        &flat
    } else {
        picture
    };

    picture
        .write_to(&mut out, format)
        .map_err(|error| error.to_string())?;

    Ok(out.into_inner())
}

/// Two frames, so that it is seen to move.
fn moving(width: u32, height: u32) -> Result<Vec<u8>, String> {
    use image::{Delay, Frame, codecs::gif::GifEncoder, codecs::gif::Repeat};

    let mut out = Vec::new();
    {
        let mut encoder = GifEncoder::new_with_speed(&mut out, 30);
        let delay = Delay::from_numer_denom_ms(500, 1);
        let frames = [1, 4]
            .map(|seed| Frame::from_parts(picture(width, height, seed).to_rgba8(), 0, 0, delay));

        encoder
            .set_repeat(Repeat::Infinite)
            .and_then(|()| encoder.encode_frames(frames))
            .map_err(|error| error.to_string())?;
    }

    Ok(out)
}

fn svg(width: u32, height: u32) -> Vec<u8> {
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}"><rect width="100%" height="100%" fill="#7c3aed"/><circle cx="50%" cy="50%" r="30%" fill="#fde047"/></svg>"##
    )
    .into_bytes()
}

/// Writes `count` images into `folder`, in albums of 500, a `formats` folder with one of each,
/// and a `broken` one. Each shape is encoded once and its bytes written many times: GPUI knows
/// an image by its path, so each is still loaded on its own.
fn generate(folder: &Path, count: usize) -> Result<Json, String> {
    let done = folder.join(format!(".done-{count}"));
    let root = folder.to_string_lossy().into_owned();

    if done.exists() {
        return Ok(json!(root));
    }

    fs::remove_dir_all(folder).ok();

    let write = |name: &str, bytes: &[u8]| {
        let path = folder.join(name);

        fs::create_dir_all(path.parent().unwrap_or(folder))
            .and_then(|()| fs::write(path, bytes))
            .map_err(|error| format!("{name}: {error}"))
    };
    let kinds = [
        ("jpg", ImageFormat::Jpeg),
        ("png", ImageFormat::Png),
        ("webp", ImageFormat::WebP),
        ("gif", ImageFormat::Gif),
    ];
    let mut shapes = Vec::new();

    for (seed, (width, height)) in SHAPES.into_iter().enumerate() {
        let picture = picture(width, height, seed as u32);
        let encoded = kinds
            .iter()
            .map(|&(extension, format)| Ok((extension, encode(&picture, format)?)))
            .collect::<Result<Vec<_>, String>>()?;

        shapes.push(encoded);
    }

    for index in 0..count {
        // Mostly JPEG, as a photo library is.
        let kind = match index % 10 {
            0..=6 => 0,
            7 => 1,
            8 => 2,
            _ => 3,
        };
        let (extension, bytes) = &shapes[index % SHAPES.len()][kind];

        write(
            &format!("album-{}/photo-{index:05}.{extension}", index / 500),
            bytes,
        )?;
    }

    let one = picture(400, 300, 3);

    for (name, format) in [
        ("formats/one.png", ImageFormat::Png),
        ("formats/one.jpg", ImageFormat::Jpeg),
        ("formats/one.webp", ImageFormat::WebP),
        ("formats/one.bmp", ImageFormat::Bmp),
        ("formats/one.tiff", ImageFormat::Tiff),
    ] {
        write(name, &encode(&one, format)?)?;
    }

    write("formats/moving.gif", &moving(200, 150)?)?;
    write("formats/drawing.svg", &svg(400, 300))?;
    write(
        "formats/big.bmp",
        &encode(&picture(3000, 2000, 5), ImageFormat::Bmp)?,
    )?;

    let jpeg = encode(&one, ImageFormat::Jpeg)?;
    let webp = encode(&one, ImageFormat::WebP)?;

    write("broken/truncated.jpg", &jpeg[..jpeg.len() / 3])?;
    write("broken/cut.webp", &webp[..40.min(webp.len())])?;
    write("broken/noise.png", &[7, 1, 3, 9].repeat(64))?;
    write("broken/empty.gif", &[])?;
    write("broken/words.jpg", b"not a picture")?;
    write(
        "broken/half.svg",
        b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect",
    )?;
    write("broken/notes.txt", b"not listed: not an image's name")?;
    fs::write(done, "").map_err(|error| error.to_string())?;

    Ok(json!(root))
}

/// The memory this process holds, as Activity Monitor counts it, in megabytes.
#[cfg(target_os = "macos")]
fn footprint() -> f64 {
    let mut usage = std::mem::MaybeUninit::<libc::rusage_info_v2>::zeroed();
    // SAFETY: `proc_pid_rusage` fills a struct of the flavour it is asked for, and says so by
    // returning 0.
    unsafe {
        let filled = libc::proc_pid_rusage(
            libc::getpid(),
            libc::RUSAGE_INFO_V2,
            usage.as_mut_ptr().cast(),
        );

        if filled == 0 {
            usage.assume_init().ri_phys_footprint as f64 / 1_048_576.
        } else {
            0.
        }
    }
}

#[cfg(target_os = "linux")]
fn footprint() -> f64 {
    let status = fs::read_to_string("/proc/self/status").unwrap_or_default();
    let kilobytes = status
        .lines()
        .find_map(|line| line.strip_prefix("VmRSS:"))
        .and_then(|held| held.trim().strip_suffix(" kB")?.parse::<f64>().ok());

    kilobytes.unwrap_or_default() / 1024.
}

#[cfg(target_os = "windows")]
fn footprint() -> f64 {
    use windows_sys::Win32::System::{
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        Threading::GetCurrentProcess,
    };

    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    let size = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    // SAFETY: the counters are filled up to the size given.
    let filled = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, size) };

    // `PagefileUsage` is what the process holds of its own, as Task Manager's commit size.
    if filled == 0 {
        0.
    } else {
        counters.PagefileUsage as f64 / 1_048_576.
    }
}

fn strings(value: &Json) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item.as_str().map(str::to_owned))
        .collect()
}

impl Module for Photos {
    fn name(&self) -> &'static str {
        "photos"
    }

    fn call(&mut self, method: &str, _payload: Json) -> Result<Json, String> {
        match method {
            "footprint" => Ok(json!(footprint())),
            _ => Err(format!("photos has no {method}")),
        }
    }

    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        let work: Box<dyn FnOnce() -> Result<Json, String> + Send> = match method {
            "list" => Box::new(move || {
                let mut found = Vec::new();

                for path in strings(&payload["paths"]) {
                    walk(Path::new(&path), false, &mut found);
                }

                Ok(Json::Array(found))
            }),
            // Only ever into the app's own data folder.
            "generate" => {
                let folder = self.data.join("test-set");

                Box::new(move || {
                    let count = payload["count"].as_u64().ok_or("generate needs a count")?;

                    generate(&folder, count.min(20_000) as usize)
                })
            }
            _ => return reply.send(cx, Err(format!("photos has no {method}"))),
        };
        let task = cx.background_spawn(async move { work() });

        cx.spawn(async move |cx| {
            let answer = task.await;

            cx.update(|cx| reply.send(cx, answer));
        })
        .detach();
    }
}

pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(Photos {
        data: context.data.clone(),
    })
}
