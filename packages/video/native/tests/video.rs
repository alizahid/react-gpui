//! Videos in a window that is on no screen, with real frames of real files. The clips are silent.
//!
//! They are two seconds of 160 by 96 pixels: blue on the left, and on the right red for a second
//! and then green. `upright.mp4` is the same with a quarter turn to the left, as a phone records,
//! so that what was on the right is at the top.

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
    macos::main();
}

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        process::Command,
        time::{Duration, Instant},
    };

    use objc2_foundation::{NSDate, NSRunLoop};
    use react_gpui::{
        Json,
        gpui::{MouseButton, ScrollDelta, ScrollEvent, point, px},
        harness::{Harness, WINDOW, at},
        json,
    };

    const WIDE: &str = "tests/wide.mp4";
    const UPRIGHT: &str = "tests/upright.mp4";

    const RED: [u8; 3] = [255, 0, 0];
    const GREEN: [u8; 3] = [0, 255, 0];
    const BLUE: [u8; 3] = [0, 0, 255];
    const WHITE: [u8; 3] = [255, 255, 255];

    pub fn main() {
        let started = Instant::now();
        let only = std::env::args()
            .nth(1)
            .filter(|name| !name.starts_with('-'));
        let tests: &[(&str, fn())] = &[
            ("plays_to_its_end_and_again", plays_to_its_end_and_again),
            ("goes_round_without_an_end", goes_round_without_an_end),
            ("shows_a_video_upright", shows_a_video_upright),
            (
                "fills_its_box_as_an_image_does",
                fills_its_box_as_an_image_does,
            ),
            (
                "shows_its_poster_until_there_is_a_frame",
                shows_its_poster_until_there_is_a_frame,
            ),
            ("is_pressed_and_has_children", is_pressed_and_has_children),
            ("waits_to_be_asked", waits_to_be_asked),
            (
                "has_another_video_for_another_src",
                has_another_video_for_another_src,
            ),
            ("says_why_it_does_not_play", says_why_it_does_not_play),
            ("plays_one_of_a_feed", plays_one_of_a_feed),
            (
                "plays_the_one_that_is_asked_for",
                plays_the_one_that_is_asked_for,
            ),
            ("starts_again_from_its_end", starts_again_from_its_end),
            (
                "plays_another_src_after_a_pause",
                plays_another_src_after_a_pause,
            ),
            (
                "waits_for_enough_of_one_asked_for_out_of_view",
                waits_for_enough_of_one_asked_for_out_of_view,
            ),
            (
                "has_the_height_of_its_first_frame",
                has_the_height_of_its_first_frame,
            ),
            (
                "shows_its_first_frame_once_it_is_opened",
                shows_its_first_frame_once_it_is_opened,
            ),
            (
                "does_not_wait_for_a_server_that_is_silent",
                does_not_wait_for_a_server_that_is_silent,
            ),
            (
                "asks_for_no_frames_of_a_sound",
                asks_for_no_frames_of_a_sound,
            ),
            ("stops_with_the_app", stops_with_the_app),
            ("keeps_no_frame_it_has_shown", keeps_no_frame_it_has_shown),
        ];

        for (name, test) in tests {
            if only
                .as_ref()
                .is_none_or(|only| name.contains(only.as_str()))
            {
                let began = Instant::now();

                test();
                println!("{name}: {:.1?}", began.elapsed());
            }
        }

        println!("all of it: {:.1?}", started.elapsed());
    }

    fn window(width: f32, height: f32) -> Harness {
        Harness::with(width, height, &[react_gpui_video::module])
    }

    /// The props of a video that tells everything, with these over them.
    fn props(more: Json) -> Json {
        let mut props = json!({
            "events": [
                "load", "playingChange", "bufferingChange", "mutedChange", "progress", "end",
                "error",
            ],
            "muted": true,
            "src": WIDE,
            "style": style(160, 96, json!({})),
        });

        for (name, value) in more.as_object().unwrap() {
            props[name] = value.clone();
        }

        props
    }

    fn style(width: u32, height: u32, more: Json) -> Json {
        let mut style = json!({
            "size": { "width": format!("{width}px"), "height": format!("{height}px") },
            "flex_shrink": 0.0,
        });

        for (name, value) in more.as_object().unwrap() {
            style[name] = value.clone();
        }

        json!([{ "d": style }])
    }

    /// A window with one video in it, which is node 2.
    fn show(window: &mut Harness, more: Json) {
        window.commit(json!([
            ["create", 2, "video.video"],
            ["props", 2, props(more)],
            ["append", WINDOW, 2],
        ]));
    }

    /// Lets this long go by, for the system too, with a frame for each 10 ms of it.
    fn run(window: &mut Harness, ms: u64) {
        let end = Instant::now() + Duration::from_millis(ms);
        let mut last = Instant::now();

        while last < end {
            let until = NSDate::dateWithTimeIntervalSinceNow(0.01);

            NSRunLoop::mainRunLoop().runUntilDate(&until);

            let now = Instant::now();

            window.cx.advance_clock(now - last);
            last = now;
            window.update(|window, cx| window.simulate_next_frame(cx));
            window.draw();
        }
    }

    /// Lets time go by until this is so.
    #[track_caller]
    fn until(window: &mut Harness, what: &str, mut so: impl FnMut(&mut Harness) -> bool) {
        let end = Instant::now() + Duration::from_secs(5);

        while !so(window) {
            assert!(Instant::now() < end, "never: {what}");
            run(window, 10);
        }
    }

    /// Whether a place in the window is of this colour, as near as a video has it.
    fn is(window: &mut Harness, x: f32, y: f32, color: [u8; 3]) -> bool {
        let seen = window.color(x, y).unwrap();

        seen.iter()
            .zip(color)
            .all(|(one, other)| one.abs_diff(other) < 24)
    }

    #[track_caller]
    fn check(window: &mut Harness, x: f32, y: f32, color: [u8; 3]) {
        let seen = window.color(x, y);

        assert!(
            is(window, x, y, color),
            "{seen:?} at {x}, {y}, not {color:?}"
        );
    }

    /// What has been heard, without where it was, but for the names in `without`.
    fn names(heard: &[Json], without: &[&str]) -> Vec<String> {
        heard
            .iter()
            .filter(|event| !without.contains(&event["type"].as_str().unwrap()))
            .map(|event| match event["type"].as_str().unwrap() {
                "playingChange" => format!("{} plays {}", event["id"], sent(event)["playing"]),
                name => format!("{} {name}", event["id"]),
            })
            .collect()
    }

    fn sent(event: &Json) -> &Json {
        &event["sent"]
    }

    /// What came with the last event of this name.
    #[track_caller]
    fn last<'a>(heard: &'a [Json], name: &str) -> &'a Json {
        sent(heard.iter().rfind(|event| event["type"] == name).unwrap())
    }

    fn position(event: &Json) -> f64 {
        sent(event)["position"].as_f64().unwrap()
    }

    /// Where the last `progress` was.
    #[track_caller]
    fn at_last(heard: &[Json]) -> f64 {
        last(heard, "progress")["position"].as_f64().unwrap()
    }

    fn ask(window: &mut Harness, id: u32, method: &str, more: Json) {
        let mut payload = more;

        payload["id"] = json!(id);
        window.call(
            "native",
            json!({ "id": 1, "module": "video", "method": method, "payload": payload }),
        );
    }

    /// Waits for an event, and gives all that was heard until then.
    #[track_caller]
    fn hear(window: &mut Harness, what: &str) -> Vec<Json> {
        let mut heard = Vec::new();

        until(window, what, |window| {
            heard.extend(window.heard());
            names(&heard, &[]).iter().any(|name| name == what)
        });
        heard
    }

    fn plays_to_its_end_and_again() {
        let mut window = window(200., 120.);

        show(&mut window, json!({ "autoPlay": true, "volume": 0 }));

        let heard = hear(&mut window, "2 plays true");

        assert_eq!(
            names(&heard, &["bufferingChange"]),
            ["2 load", "2 plays true"]
        );

        let load = last(&heard, "load");

        assert_eq!((&load["width"], &load["height"]), (&json!(160), &json!(96)));
        assert!(
            (load["duration"].as_f64().unwrap() - 2.).abs() < 0.1,
            "{load}"
        );
        until(&mut window, "a frame", |window| is(window, 40., 48., BLUE));
        check(&mut window, 120., 48., RED);
        check(&mut window, 180., 48., WHITE);

        let heard = hear(&mut window, "2 end");
        let told = names(&heard, &["progress"]);
        let times: Vec<_> = (heard.iter())
            .filter(|event| event["type"] == "progress")
            .map(position)
            .collect();

        assert_eq!(told, ["2 plays false", "2 end"]);
        assert!((6..=9).contains(&times.len()), "{times:?}");
        assert!(times.is_sorted(), "{times:?}");
        assert!(times.last().unwrap() > &1.9, "{times:?}");
        check(&mut window, 120., 48., GREEN);
        // And then there is nothing more to hear.
        run(&mut window, 300);
        assert!(window.heard().is_empty());

        ask(&mut window, 2, "play", json!({}));
        hear(&mut window, "2 plays true");
        until(&mut window, "the start", |window| {
            is(window, 120., 48., RED)
        });
        // The rate and the volume change as it plays, and it does not stop for them.
        window.commit(json!([[
            "props",
            2,
            props(json!({ "autoPlay": true, "playbackRate": 4 }))
        ]]));

        let began = Instant::now();
        let heard = hear(&mut window, "2 end");

        assert!(
            began.elapsed() < Duration::from_millis(900),
            "{:?}",
            began.elapsed()
        );
        assert_eq!(names(&heard, &["progress"]), ["2 plays false", "2 end"]);
    }

    fn goes_round_without_an_end() {
        let mut window = window(200., 120.);

        show(
            &mut window,
            json!({ "autoPlay": true, "loop": true, "startAt": 1.6 }),
        );
        until(&mut window, "a frame", |window| is(window, 40., 48., BLUE));
        // It never shows the start on its way there.
        check(&mut window, 120., 48., GREEN);
        until(&mut window, "the start", |window| {
            is(window, 120., 48., RED)
        });
        run(&mut window, 300);

        let heard = window.heard();
        let told = names(&heard, &["progress", "bufferingChange"]);

        assert_eq!(told, ["2 load", "2 plays true"]);
        assert!(at_last(&heard) < 1.);
    }

    fn shows_a_video_upright() {
        let mut window = window(200., 200.);

        show(
            &mut window,
            json!({ "src": UPRIGHT, "style": style(96, 160, json!({})) }),
        );

        let heard = hear(&mut window, "2 load");

        assert_eq!(last(&heard, "load")["width"], 96);
        assert_eq!(last(&heard, "load")["height"], 160);
        // Its first frame shows though nothing plays it.
        until(&mut window, "a frame", |window| is(window, 48., 40., RED));
        check(&mut window, 48., 120., BLUE);
        check(&mut window, 4., 156., BLUE);
        check(&mut window, 92., 4., RED);
        check(&mut window, 120., 40., WHITE);
    }

    fn fills_its_box_as_an_image_does() {
        let mut window = window(300., 200.);
        let square = |fit: &str, more: Json| {
            let mut more = more;

            more["background"] = json!("#000000");
            json!({ "objectFit": fit, "style": style(200, 200, more) })
        };
        let dark = [0, 0, 0];

        // All of it, with the room there is above and below.
        show(&mut window, square("contain", json!({})));
        until(&mut window, "a frame", |window| is(window, 50., 100., BLUE));
        check(&mut window, 150., 100., RED);
        check(&mut window, 100., 20., dark);
        check(&mut window, 100., 180., dark);

        let fit = |window: &mut Harness, fit: &str, more: Json| {
            window.commit(json!([["props", 2, props(square(fit, more))]]));
            run(window, 60);
        };

        fit(&mut window, "cover", json!({}));
        check(&mut window, 50., 5., BLUE);
        check(&mut window, 150., 195., RED);
        check(&mut window, 220., 100., WHITE);
        fit(&mut window, "fill", json!({}));
        check(&mut window, 5., 5., BLUE);
        check(&mut window, 195., 195., RED);
        // A round corner shows what is behind it, and the picture goes under the border.
        let round = |radius: &str| {
            json!({
                "corner_radii": {
                    "top_left": radius, "top_right": radius,
                    "bottom_left": radius, "bottom_right": radius,
                },
                "border_widths": { "top": "4px", "right": "4px", "bottom": "4px", "left": "4px" },
                "border_color": "#00ff00",
                "opacity": 0.5,
            })
        };

        fit(&mut window, "fill", round("60px"));
        check(&mut window, 3., 3., WHITE);
        check(&mut window, 197., 197., WHITE);
        // Half of the blue over half of the black, as GPUI fades each thing it paints.
        check(&mut window, 50., 100., [64, 64, 191]);
        // One made smaller is made again for that, though nothing plays.
        window.commit(json!([[
            "props",
            2,
            props(json!({ "style": style(40, 24, json!({})) }))
        ]]));
        run(&mut window, 60);
        check(&mut window, 10., 12., BLUE);
        check(&mut window, 30., 12., RED);
        check(&mut window, 50., 12., WHITE);
        // Without a height it has the one that goes with its width.
        window.commit(json!([[
            "props",
            2,
            props(json!({ "style": [{ "d": { "size": { "width": "80px" } } }] }))
        ]]));
        run(&mut window, 60);
        check(&mut window, 20., 44., BLUE);
        check(&mut window, 20., 52., WHITE);
    }

    fn shows_its_poster_until_there_is_a_frame() {
        let mut window = window(200., 120.);
        let yellow = [255, 255, 0];
        let poster = |src: &str| json!({ "poster": "tests/poster.png", "src": src });

        show(&mut window, poster("tests/none.mp4"));
        // It is square, in a box that is not.
        until(&mut window, "the poster", |window| {
            is(window, 80., 48., yellow)
        });
        check(&mut window, 10., 48., WHITE);
        window.commit(json!([["props", 2, props(poster(WIDE))]]));
        check(&mut window, 80., 48., yellow);
        until(&mut window, "a frame", |window| is(window, 10., 48., BLUE));
    }

    fn is_pressed_and_has_children() {
        let mut window = window(200., 400.);
        let mut video = props(json!({
            "style": [
                { "d": { "size": { "width": "160px", "height": "96px" }, "flex_shrink": 0.0 } },
                { "s": "hover", "d": { "opacity": 0.5 } },
            ],
        }));

        video["events"] = json!(["click"]);
        window.commit(json!([
            ["create", 2, "video.video"],
            ["props", 2, video],
            ["create", 3, "view"],
            ["props", 3, { "events": ["click"], "style": style(40, 20, json!({
                "background": "#00ff00",
            })) }],
            ["append", 2, 3],
            ["create", 4, "view"],
            ["props", 4, { "style": style(200, 200, json!({
                "overflow": { "x": "Scroll", "y": "Scroll" },
            })) }],
            ["append", 4, 2],
            ["create", 5, "view"],
            ["props", 5, { "style": style(160, 400, json!({})) }],
            ["append", 4, 5],
            ["append", WINDOW, 4],
        ]));
        until(&mut window, "a frame", |window| is(window, 120., 48., RED));
        // What is in it is over the picture.
        check(&mut window, 20., 10., GREEN);
        check(&mut window, 20., 40., BLUE);
        window.press(120., 48., MouseButton::Left);
        assert_eq!(names(&window.heard(), &[]), ["2 click"]);
        window.press(20., 10., MouseButton::Left);
        assert_eq!(names(&window.heard(), &[])[0], "3 click");
        window.hover(120., 48.);
        check(&mut window, 120., 48., [255, 128, 128]);
        scroll(&mut window, 120., 48., -60.);
        // It has moved from under the mouse.
        check(&mut window, 60., 60., WHITE);
        check(&mut window, 60., 20., BLUE);
    }

    fn scroll(window: &mut Harness, x: f32, y: f32, by: f32) {
        window.input(ScrollEvent {
            position: at(x, y),
            delta: ScrollDelta::Pixels(point(px(0.), px(by))),
            ..Default::default()
        });
    }

    fn waits_to_be_asked() {
        let mut window = window(200., 120.);

        window.commit(json!([
            ["create", 2, "video.video"],
            ["props", 2, props(json!({}))],
            ["append", WINDOW, 2],
        ]));
        // Before it has loaded, what is asked is kept.
        ask(&mut window, 2, "seekTo", json!({ "position": 1.5 }));

        let heard = hear(&mut window, "2 progress");

        assert_eq!(
            names(&heard, &["bufferingChange"]),
            ["2 load", "2 progress"]
        );
        assert!((at_last(&heard) - 1.5).abs() < 0.01);
        until(&mut window, "the frame there", |window| {
            is(window, 120., 48., GREEN)
        });
        // Another volume, or rate, does not start it.
        window.commit(json!([["props", 2, props(json!({ "playbackRate": 2 }))]]));
        run(&mut window, 200);
        assert!(window.heard().is_empty());

        // Of many seeks at once, it is told of the last.
        for step in 0..10 {
            ask(
                &mut window,
                2,
                "seekTo",
                json!({ "position": f64::from(step) / 20. }),
            );
        }

        let heard = hear(&mut window, "2 progress");

        run(&mut window, 100);
        assert_eq!((heard.len(), window.heard().len()), (1, 0));
        assert!((position(&heard[0]) - 0.45).abs() < 0.01, "{heard:?}");
        until(&mut window, "the frame there", |window| {
            is(window, 120., 48., RED)
        });

        ask(&mut window, 2, "play", json!({}));
        hear(&mut window, "2 plays true");
        ask(&mut window, 2, "pause", json!({}));

        let heard = window.heard();

        assert_eq!(names(&heard, &[]), ["2 progress", "2 plays false"]);
        // It is where it was paused, and stays there.
        run(&mut window, 200);
        assert!(window.heard().is_empty());
        ask(&mut window, 2, "setMuted", json!({ "muted": false }));

        let heard = window.heard();

        assert_eq!(names(&heard, &[]), ["2 mutedChange"]);
        assert_eq!(sent(&heard[0]), &json!({ "muted": false }));
        // Of one that is gone, nothing is heard.
        ask(&mut window, 9, "play", json!({}));
    }

    fn has_another_video_for_another_src() {
        let mut window = window(200., 200.);

        show(&mut window, json!({ "autoPlay": true }));
        hear(&mut window, "2 plays true");
        window.commit(json!([[
            "props",
            2,
            props(json!({ "src": UPRIGHT, "startAt": 1.5 }))
        ]]));

        let heard = hear(&mut window, "2 load");

        // The first is what the app is told of the one that is there now: it does not play.
        assert_eq!(
            names(&heard, &["progress"]).last_chunk(),
            Some(&["2 plays false".to_owned(), "2 load".to_owned()])
        );
        assert_eq!(last(&heard, "load")["height"], 160);
        until(&mut window, "its frame", |window| {
            is(window, 80., 24., GREEN)
        });
        check(&mut window, 80., 72., BLUE);
        run(&mut window, 300);
        assert!(window.heard().is_empty());
    }

    fn says_why_it_does_not_play() {
        let mut window = window(200., 120.);
        let cut = std::env::temp_dir().join(format!("react-gpui-cut-{}.mp4", std::process::id()));

        std::fs::write(&cut, &std::fs::read(WIDE).unwrap()[..1500]).unwrap();

        for (src, code) in [
            ("tests/none.mp4", "notFound"),
            ("tests", "notFound"),
            ("Cargo.toml", "unsupported"),
            // Its picture is VP9, in a file that is as any other.
            ("tests/vp9.mp4", "unsupported"),
            (cut.to_str().unwrap(), "decode"),
            // Nothing listens there, and it is this computer.
            ("http://127.0.0.1:1/video.mp4", "network"),
        ] {
            show(&mut window, json!({ "autoPlay": true, "src": src }));

            let heard = hear(&mut window, "2 error");

            assert_eq!(last(&heard, "error")["code"], code, "{heard:?}");
            assert_eq!(names(&heard, &["bufferingChange"]), ["2 error"]);
            // Once.
            run(&mut window, 100);
            assert_eq!(names(&window.heard(), &["bufferingChange"]), [""; 0]);
            window.commit(json!([["remove", WINDOW, 2], ["delete", 2]]));
        }

        std::fs::remove_file(&cut).unwrap();

        // Asked to play, it is tried again, and says so once.
        show(
            &mut window,
            json!({ "autoPlay": "visible", "src": "tests/none.mp4" }),
        );
        hear(&mut window, "2 error");
        ask(&mut window, 2, "play", json!({}));
        run(&mut window, 100);
        assert_eq!(names(&window.heard(), &["bufferingChange"]), ["2 error"]);
    }

    /// A view or a list, 100 high, that scrolls and has `count` videos in it that are 80 high.
    fn feed(window: &mut Harness, kind: &str, count: u32) {
        let mut commands = vec![
            json!(["create", 100, kind]),
            json!(["props", 100, {
                "count": count,
                "estimatedItemHeight": 80,
                "style": style(160, 100, json!({
                    "overflow": { "x": "Scroll", "y": "Scroll" },
                    "flex_direction": "Column",
                    "display": "Flex",
                })),
            }]),
            json!(["append", WINDOW, 100]),
        ];

        for index in 0..count {
            let (id, row) = (index + 2, index + 1000);
            let more = json!({
                "autoPlay": "visible",
                "loop": true,
                "objectFit": "fill",
                "style": style(160, 80, json!({})),
            });

            commands.push(json!(["create", id, "video.video"]));
            commands.push(json!(["props", id, props(more)]));

            if kind == "list" {
                commands.push(json!(["create", row, "row"]));
                commands.push(json!(["props", row, { "index": index }]));
                commands.push(json!(["append", row, id]));
                commands.push(json!(["append", 100, row]));
            } else {
                commands.push(json!(["append", 100, id]));
            }
        }

        window.commit(json!(commands));
    }

    fn plays_one_of_a_feed() {
        let mut window = window(160., 100.);
        let quiet = ["progress", "bufferingChange", "load"];

        feed(&mut window, "view", 6);

        let heard = hear(&mut window, "2 plays true");

        assert_eq!(names(&heard, &quiet), ["2 plays true"]);
        // The next one, of which less shows, has its first frame made, and is not heard of
        // otherwise.
        until(&mut window, "its first frame", |window| {
            is(window, 40., 90., BLUE)
        });
        run(&mut window, 300);
        assert_eq!(names(&window.heard(), &quiet), [""; 0]);

        // It keeps the turn until another is clearly more in view, and stops at once.
        scroll(&mut window, 80., 50., -25.);
        assert_eq!(names(&window.heard(), &quiet), [""; 0]);
        scroll(&mut window, 80., 50., -45.);

        let heard = window.heard();

        assert_eq!(names(&heard, &quiet), ["2 plays false"]);

        let left = at_last(&heard);

        assert_eq!(
            names(&hear(&mut window, "3 plays true"), &quiet),
            ["3 plays true"]
        );

        // A fast scroll starts nothing on its way.
        for _ in 0..12 {
            scroll(&mut window, 80., 50., -20.);
            run(&mut window, 20);
        }

        assert_eq!(names(&window.heard(), &quiet), ["3 plays false"]);
        hear(&mut window, "6 plays true");

        // Back at the first, it shows what it did and goes on from there.
        scroll(&mut window, 80., 50., 1000.);
        check(&mut window, 40., 40., BLUE);

        let heard = hear(&mut window, "2 plays true");

        assert_eq!(
            names(&heard, &["progress", "bufferingChange"]),
            ["6 plays false", "2 plays true"]
        );

        let heard = hear(&mut window, "2 progress");
        let on = at_last(&heard) - left;

        assert!((0. ..1.).contains(&on), "{on}");

        // No longer by its turn, all of them stop, and go on once it is so again.
        let auto = |window: &mut Harness, auto: Json| {
            let commands: Vec<_> = (2..8)
                .map(|id| {
                    json!([
                        "props",
                        id,
                        props(json!({
                            "autoPlay": auto, "loop": true, "objectFit": "fill",
                            "style": style(160, 80, json!({})),
                        }))
                    ])
                })
                .collect();

            window.heard();
            window.commit(json!(commands));
        };

        auto(&mut window, json!(false));
        run(&mut window, 300);
        assert_eq!(names(&window.heard(), &["progress"]), ["2 plays false"]);
        auto(&mut window, json!("visible"));
        assert_eq!(
            names(&hear(&mut window, "2 plays true"), &["progress"]),
            ["2 plays true"]
        );
    }

    fn plays_the_one_that_is_asked_for() {
        let quiet = ["progress", "bufferingChange", "load", "rows"];

        for kind in ["view", "list"] {
            let mut window = window(160., 100.);

            feed(&mut window, kind, 4);
            // Over the one that would have the turn.
            ask(&mut window, 3, "play", json!({}));
            assert_eq!(
                names(&hear(&mut window, "3 plays true"), &quiet),
                ["3 plays true"]
            );
            run(&mut window, 300);
            assert_eq!(names(&window.heard(), &quiet), [""; 0]);

            // Paused with more than half of it in view, nothing else starts.
            scroll(&mut window, 80., 50., -40.);
            run(&mut window, 50);
            ask(&mut window, 3, "pause", json!({}));
            run(&mut window, 400);
            assert_eq!(names(&window.heard(), &quiet), ["3 plays false"]);
            scroll(&mut window, 80., 50., 40.);
            assert_eq!(
                names(&hear(&mut window, "2 plays true"), &quiet),
                ["2 plays true"]
            );
        }
    }

    fn starts_again_from_its_end() {
        let quiet = ["progress", "bufferingChange"];
        let mut window = window(200., 120.);

        show(&mut window, json!({}));
        hear(&mut window, "2 load");
        // Dragged there, which is not to have ended.
        ask(&mut window, 2, "seekTo", json!({ "position": 99 }));

        let heard = hear(&mut window, "2 progress");

        assert_eq!(names(&heard, &quiet), [""; 0]);
        ask(&mut window, 2, "play", json!({}));
        run(&mut window, 400);

        let heard = window.heard();

        assert_eq!(names(&heard, &quiet), ["2 plays true"]);
        assert!(at_last(&heard) < 1., "{heard:?}");

        // The place an app has kept of one that ended.
        window.commit(json!([["remove", WINDOW, 2], ["delete", 2]]));
        window.heard();
        show(&mut window, json!({ "autoPlay": true, "startAt": 2 }));
        hear(&mut window, "2 plays true");
        run(&mut window, 400);

        let heard = window.heard();

        assert_eq!(names(&heard, &quiet), [""; 0]);
        assert!(at_last(&heard) < 1., "{heard:?}");
    }

    fn plays_another_src_after_a_pause() {
        let mut window = window(200., 200.);
        let visible = |src: &str| json!({ "autoPlay": "visible", "loop": true, "src": src });

        show(&mut window, visible(WIDE));
        hear(&mut window, "2 plays true");
        ask(&mut window, 2, "pause", json!({}));
        run(&mut window, 300);
        window.heard();
        window.commit(json!([["props", 2, props(visible(UPRIGHT))]]));
        assert_eq!(
            names(
                &hear(&mut window, "2 plays true"),
                &["progress", "bufferingChange"]
            ),
            ["2 load", "2 plays true"]
        );
    }

    fn waits_for_enough_of_one_asked_for_out_of_view() {
        let mut window = window(160., 100.);
        let quiet = ["progress", "bufferingChange", "load"];

        feed(&mut window, "view", 4);
        hear(&mut window, "2 plays true");
        ask(&mut window, 4, "play", json!({}));
        scroll(&mut window, 80., 50., -80.);
        hear(&mut window, "3 plays true");
        // All of the one that plays is in view, and a little of the one that was asked for.
        scroll(&mut window, 80., 50., -10.);
        run(&mut window, 300);
        assert_eq!(names(&window.heard(), &quiet), [""; 0]);
        // As much of either: it would be the other's turn still.
        scroll(&mut window, 80., 50., -25.);
        assert_eq!(
            names(&hear(&mut window, "4 plays true"), &quiet),
            ["3 plays false", "4 plays true"]
        );

        // With some of it in view, it is not to wait.
        scroll(&mut window, 80., 50., 1000.);
        hear(&mut window, "2 plays true");
        ask(&mut window, 3, "play", json!({}));
        assert_eq!(
            names(&hear(&mut window, "3 plays true"), &quiet),
            ["2 plays false", "3 plays true"]
        );
    }

    fn has_the_height_of_its_first_frame() {
        let mut window = window(200., 200.);

        show(
            &mut window,
            json!({
                "autoPlay": "visible",
                "loop": true,
                "style": [{ "d": { "size": { "width": "80px" } } }],
            }),
        );
        hear(&mut window, "2 plays true");
        check(&mut window, 20., 44., BLUE);
        check(&mut window, 20., 52., WHITE);
    }

    fn shows_its_first_frame_once_it_is_opened() {
        let mut window = window(160., 120.);
        let of = |height: u32| {
            props(json!({
                "autoPlay": "visible",
                "loop": true,
                "objectFit": "fill",
                "style": style(160, height, json!({})),
            }))
        };

        window.commit(json!([
            ["create", 2, "video.video"],
            ["props", 2, of(0)],
            ["append", WINDOW, 2],
            ["create", 3, "video.video"],
            ["props", 3, of(0)],
            ["append", WINDOW, 3],
        ]));

        // Closed for longer than a frame is waited for.
        for _ in 0..8 {
            run(&mut window, 100);
            window.cx.advance_clock(Duration::from_secs(1));
        }

        window.commit(json!([["props", 2, of(60)], ["props", 3, of(60)]]));
        until(&mut window, "both of their pictures", |window| {
            is(window, 40., 45., BLUE) && is(window, 40., 105., BLUE)
        });
    }

    fn does_not_wait_for_a_server_that_is_silent() {
        // It takes the connection, and says nothing.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let silent = format!("http://{}/video.mp4", server.local_addr().unwrap());
        let mut window = window(160., 180.);
        let mut commands = Vec::new();

        // The second is the nearest to the middle, and has the turn.
        for (id, src) in [(2, silent.as_str()), (3, WIDE), (4, UPRIGHT)] {
            let more = json!({
                "autoPlay": "visible",
                "loop": true,
                "objectFit": "fill",
                "src": src,
                "style": style(160, 60, json!({})),
            });

            commands.push(json!(["create", id, "video.video"]));
            commands.push(json!(["props", id, props(more)]));
            commands.push(json!(["append", WINDOW, id]));
        }

        window.commit(json!(commands));
        hear(&mut window, "3 plays true");
        run(&mut window, 200);
        check(&mut window, 40., 165., WHITE);
        window.cx.advance_clock(Duration::from_secs(4));
        until(&mut window, "the first frame of the third", |window| {
            is(window, 40., 165., BLUE)
        });
    }

    fn asks_for_no_frames_of_a_sound() {
        let mut window = window(200., 120.);
        let sound = std::env::temp_dir().join(format!("react-gpui-{}.wav", std::process::id()));
        let (rate, samples) = (8000_u32, 16000_u32);
        let mut bytes = Vec::new();

        // Two seconds of silence, a byte for each sample.
        for part in [
            &b"RIFF"[..],
            &(36 + samples).to_le_bytes(),
            b"WAVEfmt ",
            &16_u32.to_le_bytes(),
            &[1, 0, 1, 0],
            &rate.to_le_bytes(),
            &rate.to_le_bytes(),
            &[1, 0, 8, 0],
            b"data",
            &samples.to_le_bytes(),
            &vec![128; samples as usize],
        ] {
            bytes.extend_from_slice(part);
        }

        std::fs::write(&sound, bytes).unwrap();

        let mut asked = |src: &str| {
            show(&mut window, json!({ "autoPlay": true, "src": src }));
            hear(&mut window, "2 plays true");
            run(&mut window, 100);

            let asked = window.update(|window, cx| window.simulate_next_frame(cx));

            window.commit(json!([["remove", WINDOW, 2], ["delete", 2]]));
            window.heard();
            asked
        };

        assert_eq!((asked(sound.to_str().unwrap()), asked(WIDE)), (0, 1));
        std::fs::remove_file(&sound).unwrap();
    }

    fn stops_with_the_app() {
        let mut window = window(160., 100.);

        show(&mut window, json!({ "autoPlay": true, "loop": true }));
        hear(&mut window, "2 plays true");
        window.reload(json!([
            ["create", 1, "window"],
            ["props", 1, { "backgroundColor": "#ffffff" }],
            ["append", 0, 1],
        ]));
        window.heard();
        run(&mut window, 400);
        assert!(window.heard().is_empty());
        check(&mut window, 40., 40., WHITE);

        // A video that is taken away is as quiet.
        let mut window = self::window(160., 100.);

        show(&mut window, json!({ "autoPlay": true, "loop": true }));
        hear(&mut window, "2 plays true");
        window.commit(json!([["remove", WINDOW, 2], ["delete", 2]]));
        window.heard();
        run(&mut window, 400);
        assert!(window.heard().is_empty());
    }

    /// What the system says this process uses, in megabytes.
    fn footprint() -> f64 {
        let id = std::process::id().to_string();
        let said = Command::new("/usr/bin/footprint").arg(id).output().unwrap();
        let said = String::from_utf8_lossy(&said.stdout).into_owned();
        let line = said.split("Footprint: ").nth(1).unwrap();
        let mut words = line.split_whitespace();
        let count: f64 = words.next().unwrap().parse().unwrap();

        match words.next().unwrap() {
            "GB" => count * 1024.,
            "KB" => count / 1024.,
            _ => count,
        }
    }

    fn keeps_no_frame_it_has_shown() {
        let mut window = window(160., 96.);

        // In the four seconds there are some 160 frames of 60 KB, ten megabytes of them.
        show(
            &mut window,
            json!({ "autoPlay": true, "loop": true, "playbackRate": 2 }),
        );
        hear(&mut window, "2 plays true");
        run(&mut window, 1500);

        let before = footprint();

        run(&mut window, 4000);

        let after = footprint();

        assert!(after - before < 5., "{before} MB, and then {after} MB");
    }
}
