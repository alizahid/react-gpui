//! The icon a Windows program has in its own file, which Explorer, the taskbar and the
//! program's windows all show: `react-gpui --icon <icon> <program>` puts it there, when an app
//! is packaged. The icon is an `.ico`, taken as it is, or a PNG, drawn at every size here.

#[cfg(any(windows, test))]
use image::{ImageFormat, imageops::FilterType};

/// The sizes an icon made from one PNG has: 16 to 48 pixels are what Windows draws at each
/// scale of the display in a title bar, the taskbar and a list, and the rest are for tiles.
#[cfg(any(windows, test))]
const SIZES: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];

/// One picture of an icon: its size and colors as an `.ico` says them, and the picture.
#[cfg(any(windows, test))]
struct Picture {
    about: [u8; 12],
    data: Vec<u8>,
}

/// The pictures in an icon file: the ones an `.ico` has, or a PNG at each of `SIZES`.
#[cfg(any(windows, test))]
fn pictures(file: &[u8]) -> Result<Vec<Picture>, String> {
    // An `.ico` starts with a zero, a one for what it is, and how many pictures it has. Each
    // then has 16 bytes: 12 about it, how long it is and where in the file it starts.
    if file.starts_with(&[0, 0, 1, 0]) {
        let number = |at: usize, length: usize| {
            file.get(at..at + length).map(|bytes| {
                bytes
                    .iter()
                    .rev()
                    .fold(0usize, |number, byte| number << 8 | usize::from(*byte))
            })
        };
        let count = number(4, 2).unwrap_or(0);

        return (0..count)
            .map(|index| {
                let at = 6 + index * 16;
                let (length, start) = (number(at + 8, 4)?, number(at + 12, 4)?);

                Some(Picture {
                    about: file.get(at..at + 12)?.try_into().ok()?,
                    data: file.get(start..start + length)?.to_vec(),
                })
            })
            .collect::<Option<Vec<_>>>()
            .filter(|pictures| !pictures.is_empty())
            .ok_or_else(|| "the icon is not a whole .ico file".to_owned());
    }

    let image = image::load_from_memory_with_format(file, ImageFormat::Png)
        .map_err(|error| format!("the icon is neither an .ico nor a PNG: {error}"))?;

    SIZES
        .iter()
        .map(|&size| {
            let mut data = std::io::Cursor::new(Vec::new());

            image
                .resize_exact(size, size, FilterType::Lanczos3)
                .write_to(&mut data, ImageFormat::Png)
                .map_err(|error| error.to_string())?;

            let data = data.into_inner();
            // A side of 256 is written as 0. One plane, 32 bits a pixel.
            let side = size as u8;
            let mut about = [side, side, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0];

            about[8..].copy_from_slice(&(data.len() as u32).to_le_bytes());

            Ok(Picture { about, data })
        })
        .collect()
}

/// What a program has in place of an `.ico`'s list of pictures: the same list, with the
/// number each picture is kept under in the program where the `.ico` says where it starts.
#[cfg(any(windows, test))]
fn group(pictures: &[Picture]) -> Vec<u8> {
    let mut group = vec![0, 0, 1, 0];

    group.extend((pictures.len() as u16).to_le_bytes());

    for (index, picture) in pictures.iter().enumerate() {
        group.extend(picture.about);
        group.extend((index as u16 + 1).to_le_bytes());
    }

    group
}

/// Puts the icon at `icon` in the program at `program`, as the icon GPUI gives its windows:
/// the one numbered 1.
#[cfg(windows)]
pub fn stamp(icon: &str, program: &str) -> Result<(), String> {
    use std::{ffi::c_void, os::windows::ffi::OsStrExt};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn BeginUpdateResourceW(file: *const u16, delete: i32) -> *mut c_void;
        fn UpdateResourceW(
            update: *mut c_void,
            kind: *const u16,
            name: *const u16,
            language: u16,
            data: *const c_void,
            size: u32,
        ) -> i32;
        fn EndUpdateResourceW(update: *mut c_void, discard: i32) -> i32;
    }

    // What Windows calls a picture of an icon, and a list of them.
    const PICTURE: usize = 3;
    const GROUP: usize = 14;
    // American English, which is what a resource is in unless it says otherwise.
    const LANGUAGE: u16 = 1033;

    let file = std::fs::read(icon).map_err(|error| format!("could not read {icon}: {error}"))?;
    let pictures = pictures(&file)?;
    let path: Vec<u16> = std::ffi::OsStr::new(program)
        .encode_wide()
        .chain([0])
        .collect();
    let failed = || {
        format!(
            "could not put the icon in {program}: {}",
            std::io::Error::last_os_error()
        )
    };

    // SAFETY: the path ends in a zero, each resource is given with its own length, a kind and
    // a name under 65536 are numbers and not strings, and the update is ended once.
    unsafe {
        let update = BeginUpdateResourceW(path.as_ptr(), 0);

        if update.is_null() {
            return Err(failed());
        }

        let put = |kind: usize, name: usize, data: &[u8]| {
            UpdateResourceW(
                update,
                kind as *const u16,
                name as *const u16,
                LANGUAGE,
                data.as_ptr().cast(),
                data.len() as u32,
            ) != 0
        };
        let all = pictures
            .iter()
            .enumerate()
            .all(|(index, picture)| put(PICTURE, index + 1, &picture.data))
            && put(GROUP, 1, &group(&pictures));

        if EndUpdateResourceW(update, i32::from(!all)) == 0 || !all {
            return Err(failed());
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_icon_is_the_pictures_of_an_ico_or_a_png_at_every_size() {
        let mut png = std::io::Cursor::new(Vec::new());

        image::RgbaImage::from_pixel(64, 64, image::Rgba([255, 0, 0, 255]))
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();

        let drawn = pictures(png.get_ref()).unwrap();

        assert_eq!(drawn.len(), SIZES.len());
        assert_eq!(drawn[0].about[..2], [16, 16]);
        // 256 does not fit in a byte, and is written as 0.
        assert_eq!(drawn[6].about[..2], [0, 0]);
        assert!(drawn[6].data.starts_with(b"\x89PNG"));

        // An `.ico` with one picture of 32 pixels, three bytes long, right after its entry.
        let mut ico = vec![0, 0, 1, 0, 1, 0];

        ico.extend([32, 32, 0, 0, 1, 0, 32, 0, 3, 0, 0, 0, 22, 0, 0, 0]);
        ico.extend([7, 8, 9]);

        let read = pictures(&ico).unwrap();

        assert_eq!(read.len(), 1);
        assert_eq!(read[0].data, [7, 8, 9]);
        // In the program the picture is known by its number, 1, and not by where it starts.
        assert_eq!(
            group(&read),
            [
                0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, 3, 0, 0, 0, 1, 0
            ]
        );

        // One that says it has a picture where the file has ended is not an icon.
        assert!(pictures(&ico[..22]).is_err());
        assert!(pictures(b"neither").is_err());
    }
}
