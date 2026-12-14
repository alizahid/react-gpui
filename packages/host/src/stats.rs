//! What a `<Window stats>` shows in its corner: what the main thread did with the last half
//! second. GPUI's own frame timings are behind its `profiler` feature, which this does not turn
//! on, so a frame here is a draw of a window's root view.

use std::{
    cell::RefCell,
    time::{Duration, Instant},
};

#[derive(Default)]
struct Meter {
    since: Option<Instant>,
    frames: u32,
    build: Duration,
    js: Duration,
    cpu: Option<Duration>,
    shown: String,
}

thread_local! {
    static METER: RefCell<Meter> = RefCell::default();
}

/// Time the main thread spent in JavaScript.
pub fn js(spent: Duration) {
    METER.with_borrow_mut(|meter| meter.js += spent);
}

/// Counts a frame, which took `build` to turn the tree into elements, and gives the lines to
/// show. They change twice a second.
// ponytail: the frames of every window are counted together, and the numbers are as old as the
// last frame. Count by window, and draw on a timer, if a meter must be right while nothing moves.
pub fn frame(build: Duration) -> String {
    METER.with_borrow_mut(|meter| {
        let now = Instant::now();
        let elapsed = now - *meter.since.get_or_insert(now);

        meter.frames += 1;
        meter.build += build;

        if elapsed >= Duration::from_millis(500) {
            let seconds = elapsed.as_secs_f64();
            let percent = |spent: Duration| 100. * spent.as_secs_f64() / seconds;
            let cpu = cpu();
            let mut lines = vec![
                format!("{:.0} fps", f64::from(meter.frames) / seconds),
                format!(
                    "build {:.2} ms",
                    1000. * meter.build.as_secs_f64() / f64::from(meter.frames)
                ),
                format!("js {:.0}%", percent(meter.js)),
            ];

            if let (Some(before), Some(after)) = (meter.cpu, cpu) {
                lines.push(format!("cpu {:.0}%", percent(after.saturating_sub(before))));
            }
            if let Some(bytes) = memory() {
                lines.push(format!("mem {:.0} MB", bytes as f64 / 1_048_576.));
            }

            *meter = Meter {
                since: Some(now),
                cpu,
                shown: lines.join("\n"),
                ..Meter::default()
            };
        }

        meter.shown.clone()
    })
}

/// The processor time this process has had so far, on all its threads: over 100% of a second
/// is more than one core.
#[cfg(unix)]
fn cpu() -> Option<Duration> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: `getrusage` fills the struct it is given, and says so by returning 0.
    let usage = unsafe {
        if libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) != 0 {
            return None;
        }

        usage.assume_init()
    };
    let time = |time: libc::timeval| {
        Duration::from_secs(time.tv_sec as u64) + Duration::from_micros(time.tv_usec as u64)
    };

    Some(time(usage.ru_utime) + time(usage.ru_stime))
}

#[cfg(not(unix))]
fn cpu() -> Option<Duration> {
    None
}

/// The memory this process holds, as Activity Monitor counts it.
#[cfg(target_os = "macos")]
fn memory() -> Option<u64> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage_info_v2>::zeroed();
    // SAFETY: `proc_pid_rusage` fills a struct of the flavour it is asked for, and says so by
    // returning 0.
    unsafe {
        let filled = libc::proc_pid_rusage(
            libc::getpid(),
            libc::RUSAGE_INFO_V2,
            usage.as_mut_ptr().cast(),
        );

        (filled == 0).then(|| usage.assume_init().ri_phys_footprint)
    }
}

#[cfg(not(target_os = "macos"))]
fn memory() -> Option<u64> {
    None
}
