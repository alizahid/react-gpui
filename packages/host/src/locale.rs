//! What the device is set to, which `Intl` starts from: see core's `intl.ts`.

use serde_json::{Value as Json, json};

pub fn settings() -> Json {
    // `C` and `POSIX` are Linux's words for no locale at all, which `Intl` refuses as one.
    let locale = sys_locale::get_locales().find(|name| !matches!(&**name, "" | "C" | "POSIX"));
    let mut settings = written(locale.as_deref().unwrap_or("en-US"));

    settings["locale"] = json!(locale);
    settings["timeZone"] = json!(iana_time_zone::get_timezone().ok());
    settings
}

/// How dates, times and numbers are written: the calendar, the digits, whether a day, a month and
/// a year are padded, and whether the hours of a day are counted twice to 12 or once to 24. Each
/// is as CLDR names it.
#[cfg(target_os = "macos")]
fn written(locale: &str) -> Json {
    use objc2_foundation::{NSLocale, NSString};

    let current = NSLocale::currentLocale();
    // What the system has for this app speaks the app's language, which may not be the user's.
    // Theirs is then asked for, though without what they changed of it in System Settings.
    let language = locale.split('-').next().unwrap_or_default();

    if current.languageCode().to_string() == language {
        of(&current)
    } else {
        of(&NSLocale::localeWithLocaleIdentifier(&NSString::from_str(
            locale,
        )))
    }
}

/// Windows keeps all of it for the user, with what they changed of it in Settings.
#[cfg(target_os = "windows")]
fn written(_locale: &str) -> Json {
    use windows_sys::Win32::Globalization::{
        GetLocaleInfoEx, LOCALE_ICALENDARTYPE, LOCALE_IDIGITSUBSTITUTION, LOCALE_RETURN_NUMBER,
        LOCALE_SNATIVEDIGITS, LOCALE_SSHORTDATE, LOCALE_STIMEFORMAT,
    };

    // The longest of these is a date pattern, which is 80 at most.
    let text = |what| {
        let mut buffer = [0u16; 128];
        // SAFETY: no name is the user's own locale, and the length is the buffer's.
        let length = unsafe {
            GetLocaleInfoEx(
                std::ptr::null(),
                what,
                buffer.as_mut_ptr(),
                buffer.len() as i32,
            )
        };

        // The length counts the closing nul, and is 0 when there is no answer.
        String::from_utf16_lossy(&buffer[..(length.max(1) - 1) as usize])
    };
    let number = |what| {
        let mut number = 0u32;
        // SAFETY: a number is returned as the 32 bits that two UTF-16 units are.
        unsafe {
            GetLocaleInfoEx(
                std::ptr::null(),
                what | LOCALE_RETURN_NUMBER,
                (&raw mut number).cast(),
                2,
            );
        }

        number
    };
    // 2 is the locale's own digits. The others leave numbers in 0 to 9.
    let digits = if number(LOCALE_IDIGITSUBSTITUTION) == 2 {
        text(LOCALE_SNATIVEDIGITS).chars().next().unwrap_or('0')
    } else {
        '0'
    };

    dated(
        windows_calendar(number(LOCALE_ICALENDARTYPE)),
        numbering(digits),
        padding(&text(LOCALE_SSHORTDATE)),
        cycle(&text(LOCALE_STIMEFORMAT)),
    )
}

/// What the environment asks for, such as `LC_TIME`. The C locale of the process is left alone.
#[cfg(target_os = "linux")]
fn written(locale: &str) -> Json {
    // SAFETY: an empty name is the environment's, and no locale is built on another.
    let time = unsafe { libc::newlocale(libc::LC_TIME_MASK, c"".as_ptr(), std::ptr::null_mut()) };
    let (mut date, mut clock) = (String::new(), String::new());

    // Null when the environment names a locale that is not installed.
    if !time.is_null() {
        // SAFETY: the strings live as long as the locale, and are copied before that is freed.
        unsafe {
            for (pattern, what) in [(&mut date, libc::D_FMT), (&mut clock, libc::T_FMT)] {
                *pattern = std::ffi::CStr::from_ptr(libc::nl_langinfo_l(what, time))
                    .to_string_lossy()
                    .into_owned();
            }
            libc::freelocale(time);
        }
    }

    let (calendar, digits) = usual(locale);

    dated(
        calendar,
        digits,
        strftime_padding(&date),
        strftime_cycle(&clock),
    )
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn written(_locale: &str) -> Json {
    dated("gregory", "latn", [false; 3], "h23")
}

/// Whether a year, a month and a day are written with two digits.
type Padding = [bool; 3];

fn dated(calendar: &str, digits: &str, [year, month, day]: Padding, cycle: &str) -> Json {
    let padded = |two: bool| if two { "2-digit" } else { "numeric" };

    json!({
        "calendar": calendar,
        "numberingSystem": digits,
        "year": padded(year),
        "month": padded(month),
        "day": padded(day),
        "hourCycle": cycle,
    })
}

/// The name of the digits that `zero` is the first of.
#[cfg(not(target_os = "linux"))]
fn numbering(zero: char) -> &'static str {
    match zero {
        '٠' => "arab",
        '۰' => "arabext",
        '०' => "deva",
        '০' => "beng",
        '၀' => "mymr",
        '༠' => "tibt",
        _ => "latn",
    }
}

/// The padding in a pattern of letters, such as `dd/MM/y`, which macOS and Windows both use.
#[cfg(any(test, not(target_os = "linux")))]
fn padding(pattern: &str) -> Padding {
    let count = |field: char| pattern.chars().filter(|&letter| letter == field).count();

    [
        count('y') == 2,
        count('M') + count('L') == 2,
        count('d') == 2,
    ]
}

/// How the hours are counted in such a pattern of a time, `h:mm a` or `HH:mm`. French has an `h`
/// for a word in it too, `HH 'h'`.
#[cfg(any(test, not(target_os = "linux")))]
fn cycle(pattern: &str) -> &'static str {
    if pattern.contains(['h', 'K']) && !pattern.contains(['H', 'k']) {
        "h12"
    } else {
        "h23"
    }
}

/// The same of a `strftime` pattern, where `%r` is a time with AM or PM.
#[cfg(any(test, target_os = "linux"))]
fn strftime_cycle(pattern: &str) -> &'static str {
    let twelve = ["%r", "%I", "%-I", "%OI", "%l"];

    if twelve.iter().any(|field| pattern.contains(field)) {
        "h12"
    } else {
        "h23"
    }
}

/// The padding in a `strftime` pattern, such as `%d.%m.%Y`, which Linux uses. A year of `%y` is
/// not heard: many of glibc's locales write one where `Intl`, going by CLDR, writes all of it.
#[cfg(any(test, target_os = "linux"))]
fn strftime_padding(pattern: &str) -> Padding {
    let mut padding = [false; 3];
    let mut letters = pattern.chars();

    while letters.any(|letter| letter == '%') {
        let mut bare = false;
        // Past what changes how a field is written. `-` takes its padding away.
        let field = letters.find(|&letter| {
            bare |= letter == '-';
            !matches!(letter, '-' | '_' | '0' | '^' | '#' | 'E' | 'O')
        });

        match field {
            Some('m') => padding[1] = !bare,
            Some('d') => padding[2] = !bare,
            // `%m/%d/%y` and `%Y-%m-%d`.
            Some('D') => padding = [false, true, true],
            Some('F') => padding = [false, true, true],
            _ => {}
        }
    }

    padding
}

/// The calendar and digits CLDR gives a locale, for Linux, which keeps neither.
///
/// ponytail: a table, not asked of the system, so a user who chose otherwise is not heard. Left
/// out are the scripts few write numbers in, such as N'Ko and Ol Chiki.
#[cfg(any(all(test, target_os = "macos"), target_os = "linux"))]
fn usual(locale: &str) -> (&'static str, &'static str) {
    let mut parts = locale.split('-');
    let language = parts.next().unwrap_or_default();
    // Empty when the locale names no region.
    let region = parts.next_back().unwrap_or_default();
    let calendar = match (language, region) {
        ("th", _) | (_, "TH") => "buddhist",
        ("fa" | "mzn", _) | ("ps", "" | "AF") | ("uz", "AF" | "Arab") | ("ckb" | "lrc", "IR") => {
            "persian"
        }
        (_, "SA") => "islamic-umalqura",
        _ => "gregory",
    };
    let digits = match (language, region) {
        // The Maghreb and the Emirates write 0 to 9, as does Arabic of no region.
        ("ar", "" | "AE" | "DZ" | "EH" | "LY" | "MA" | "TN") => "latn",
        ("ar" | "ckb" | "sd", _) => "arab",
        ("fa" | "ks" | "lrc" | "mzn" | "ps", _) => "arabext",
        ("pa" | "uz", _) if locale.contains("-Ara") => "arabext",
        ("as" | "mni", _) => "beng",
        ("bgc" | "bho" | "ne" | "raj" | "sa", _) => "deva",
        ("dz", _) => "tibt",
        ("my", _) => "mymr",
        _ => "latn",
    };

    (calendar, digits)
}

/// The name of one of Windows' `CAL_` numbers.
#[cfg(any(test, target_os = "windows"))]
fn windows_calendar(number: u32) -> &'static str {
    match number {
        3 => "japanese",
        4 => "roc",
        6 => "islamic-civil",
        7 => "buddhist",
        8 => "hebrew",
        22 => "persian",
        23 => "islamic-umalqura",
        _ => "gregory",
    }
}

#[cfg(target_os = "macos")]
fn of(locale: &objc2_foundation::NSLocale) -> Json {
    use objc2_foundation::{NSDateFormatter, NSNumber, NSNumberFormatter, ns_string};

    let calendar = locale.calendarIdentifier().to_string();
    let pattern = |template| {
        NSDateFormatter::dateFormatFromTemplate_options_locale(template, 0, Some(locale))
            .map(|pattern| pattern.to_string())
            .unwrap_or_default()
    };
    let numbers = NSNumberFormatter::new();

    numbers.setLocale(Some(locale));

    let zero = numbers
        .stringFromNumber(&NSNumber::new_i32(0))
        .and_then(|zero| zero.to_string().chars().find(|digit| digit.is_numeric()))
        .unwrap_or('0');

    dated(
        match calendar.as_str() {
            "gregorian" => "gregory",
            "ethiopic-amete-alem" => "ethioaa",
            other => other,
        },
        numbering(zero),
        // The order and padding this locale writes a short date of numbers with, as `dd/MM/y`.
        padding(&pattern(ns_string!("yMd"))),
        // An hour, the way the locale has it, or the user where they chose the other.
        cycle(&pattern(ns_string!("j"))),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    use objc2_foundation::{NSLocale, NSString, ns_string};

    #[cfg(target_os = "macos")]
    #[test]
    fn a_locale_says_how_it_writes_dates_and_numbers() {
        let of = |id| of(&NSLocale::localeWithLocaleIdentifier(id));
        let written = |calendar, digits, month, day, cycle| {
            json!({
                "calendar": calendar,
                "numberingSystem": digits,
                "year": "numeric",
                "month": month,
                "day": day,
                "hourCycle": cycle,
            })
        };

        assert_eq!(
            of(ns_string!("en_US")),
            written("gregory", "latn", "numeric", "numeric", "h12")
        );
        assert_eq!(
            of(ns_string!("en_GB")),
            written("gregory", "latn", "2-digit", "2-digit", "h23")
        );
        assert_eq!(
            of(ns_string!("th_TH")),
            written("buddhist", "latn", "numeric", "numeric", "h23")
        );
        assert_eq!(
            of(ns_string!("fa_IR")),
            written("persian", "arabext", "numeric", "numeric", "h23")
        );
        assert_eq!(
            of(ns_string!("ar_SA")),
            written("islamic-umalqura", "arab", "numeric", "numeric", "h12")
        );
    }

    /// Linux keeps no calendar or digits, so what is written down for it is held to CLDR's,
    /// which macOS has.
    #[cfg(target_os = "macos")]
    #[test]
    fn linux_is_given_what_macos_has() {
        for locale in [
            "en-US",
            "en-SA",
            "en-TH",
            "de-DE",
            "th-TH",
            "fa-IR",
            "fa-AF",
            "ps-AF",
            "ps-PK",
            "ar",
            "ar-SA",
            "ar-EG",
            "ar-AE",
            "ar-MA",
            "ar-DZ",
            "ar-IQ",
            "ar-JO",
            "ar-LB",
            "ar-QA",
            "as-IN",
            "bn-BD",
            "bn-IN",
            "ckb-IQ",
            "ckb-IR",
            "dz-BT",
            "ks-IN",
            "lrc-IQ",
            "lrc-IR",
            "mr-IN",
            "my-MM",
            "mzn-IR",
            "ne-NP",
            "sd-PK",
            "ur-IN",
            "ur-PK",
            "uz-Arab-AF",
            "uz-UZ",
            "pa-IN",
            "pa-Arab-PK",
        ] {
            let mac = of(&NSLocale::localeWithLocaleIdentifier(&NSString::from_str(
                locale,
            )));
            let (calendar, digits) = usual(locale);

            assert_eq!(mac["calendar"], calendar, "{locale}");
            assert_eq!(mac["numberingSystem"], digits, "{locale}");
        }
    }

    #[test]
    fn a_date_pattern_says_what_is_padded() {
        assert_eq!(padding("M/d/yyyy"), [false, false, false]);
        assert_eq!(padding("dd.MM.yy"), [true, true, true]);
        assert_eq!(strftime_padding("%m/%d/%Y"), [false, true, true]);
        assert_eq!(strftime_padding("%-d.%-m.%y"), [false, false, false]);
        assert_eq!(strftime_padding("%e/%m/%Ey"), [false, true, false]);
        assert_eq!(strftime_padding("%F"), [false, true, true]);
        assert_eq!(strftime_padding("100% %"), [false, false, false]);
        assert_eq!(windows_calendar(7), "buddhist");
    }

    #[test]
    fn a_time_pattern_says_how_the_hours_are_counted() {
        for (pattern, wanted) in [
            ("h a", "h12"),
            ("h:mm:ss tt", "h12"),
            ("HH 'h'", "h23"),
            ("", "h23"),
        ] {
            assert_eq!(cycle(pattern), wanted, "{pattern}");
        }
        for (pattern, wanted) in [
            ("%r", "h12"),
            ("%I:%M:%S  %p", "h12"),
            ("%T", "h23"),
            ("%H:%M:%S", "h23"),
            ("", "h23"),
        ] {
            assert_eq!(strftime_cycle(pattern), wanted, "{pattern}");
        }
    }
}
