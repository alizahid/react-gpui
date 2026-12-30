//! Both halves of a player together, over the system's own: the JavaScript is bundled with Bun, and
//! runs in a host as it does in an app. What plays is silence, at no volume.
//!
//! It has a `main` of its own, as the system's players want the main thread, and its run loop going.
//! It has the crate's files as its own too, but for what the system shows as playing now: that is
//! the computer's, and somebody may be using it.

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
#[allow(unused)]
#[path = "../src/player.rs"]
mod player;
#[cfg(target_os = "macos")]
#[path = "../src/players.rs"]
mod players;
#[cfg(target_os = "macos")]
#[allow(unused)]
#[path = "../src/sounds.rs"]
mod sounds;

/// In the place of what the system shows: the title is noted, and there are no keys.
#[cfg(target_os = "macos")]
mod now_playing {
    use std::{path::Path, sync::Mutex};

    use async_channel::Sender;
    use react_gpui::Json;

    use crate::player::Player;

    /// The title that is shown, or null.
    pub static SHOWN: Mutex<Json> = Mutex::new(Json::Null);

    pub struct NowPlaying {
        pub id: u64,
    }

    impl NowPlaying {
        pub fn new(id: u64, _: &Sender<Json>) -> Self {
            Self { id }
        }

        pub fn track(&mut self, track: &Json, _: bool) -> Option<String> {
            *SHOWN.lock().unwrap() = track["title"].clone();
            None
        }

        pub fn pictures(&self, _: &str) -> bool {
            false
        }

        pub fn show(&mut self, _: &Player) {}

        pub fn picture(&mut self, (): ()) {}
    }

    impl Drop for NowPlaying {
        fn drop(&mut self) {
            *SHOWN.lock().unwrap() = Json::Null;
        }
    }

    pub fn fetch(_: &Path, _: &str) -> Option<Vec<u8>> {
        None
    }

    pub fn artwork(_: Vec<u8>) -> Option<()> {
        None
    }
}

#[cfg(target_os = "macos")]
fn main() {
    macos::main();
}

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        path::PathBuf,
        process::Command,
        ptr::NonNull,
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        },
        time::{Duration, Instant},
    };

    use block2::RcBlock;
    use objc2_av_foundation::AVPlayerItemDidPlayToEndTimeNotification;
    use objc2_foundation::{NSDate, NSNotification, NSNotificationCenter, NSRunLoop};
    use react_gpui::{Json, harness::Harness, json};

    use crate::{now_playing::SHOWN, players::Audio};

    struct App {
        window: Harness,
        folder: PathBuf,
    }

    /// This many seconds of silence.
    fn silence(seconds: f64) -> Vec<u8> {
        let samples = (seconds * 8000.) as u32;
        let mut wav = b"RIFF".to_vec();

        wav.extend((36 + samples).to_le_bytes());
        wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data");
        wav.extend(samples.to_le_bytes());
        wav.resize(44 + samples as usize, 0x80);
        wav
    }

    /// The JavaScript half, with what each check has to go by.
    fn bundle(folder: &std::path::Path) -> String {
        let source = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/player.ts");
        let bridge = concat!(env!("CARGO_MANIFEST_DIR"), "/../../core/src/host.ts");
        let entry = folder.join("entry.ts");

        std::fs::write(
            &entry,
            format!(
                "import {{ createPlayers }} from {source:?}
                 import {{ native }} from {bridge:?}
                 const make = createPlayers(native('audio'))
                 const src = (name) => (name.startsWith('http') ? '' : FOLDER) + name
                 globalThis.open = (names) => {{
                     globalThis.inside?.release()
                     const inside = make(names.map(src))
                     globalThis.inside = inside
                     globalThis.player = inside.player
                     globalThis.seen = []
                     const note = (what) => what !== seen.at(-1) && seen.push(what)
                     const name = () => inside.state().track?.id.replace(FOLDER, '')
                     inside.subscribe(() => {{
                         const {{ error, playing }} = inside.state()
                         note(`${{playing ? 'plays' : 'stops'}} ${{name()}}${{error ? ' ' + error.code : ''}}`)
                     }})
                     inside.attach()
                     player.setVolume(0)
                 }}
                 globalThis.set = (names) => player.setQueue(names.map(src))",
            ),
        )
        .unwrap();

        let built = Command::new("bun")
            .args(["build", "--format=iife"])
            .arg(&entry)
            .output()
            .expect("Bun bundles the JavaScript half");

        assert!(
            built.status.success(),
            "{}",
            String::from_utf8_lossy(&built.stderr)
        );
        format!(
            "globalThis.FOLDER = {:?};\n{}; ''",
            format!("{}/", folder.display()),
            String::from_utf8(built.stdout).unwrap()
        )
    }

    impl App {
        fn new() -> Self {
            let folder =
                std::env::temp_dir().join(format!("react-gpui-player-{}", std::process::id()));

            std::fs::create_dir_all(&folder).unwrap();

            for (name, seconds) in [
                ("a.wav", 0.4),
                ("b.wav", 0.4),
                ("c.wav", 0.4),
                ("click.wav", 0.05),
                ("long.wav", 20.),
            ] {
                std::fs::write(folder.join(name), silence(seconds)).unwrap();
            }

            std::fs::write(folder.join("broken.mp3"), "not a sound").unwrap();
            // Matroska, by its first bytes.
            std::fs::write(folder.join("video.mkv"), b"\x1a\x45\xdf\xa3").unwrap();

            let mut window =
                Harness::with(50., 50., &[|context| Box::new(Audio::new(&context.root))]);

            window.run(&bundle(&folder));
            Self { window, folder }
        }

        /// Runs some JavaScript in the app, and does what it asked for.
        fn run(&mut self, source: &str) {
            self.window.run(&format!("{source}; ''"));
            self.window.call("now", Json::Null);
        }

        fn ask(&mut self, source: &str) -> Json {
            serde(&self.window.run(&format!("JSON.stringify({source})")))
        }

        /// Lets time go by, for the system and for GPUI, whose clock is the test's to wind.
        fn wait(&mut self, ms: u64) {
            let end = Instant::now() + Duration::from_millis(ms);

            while Instant::now() < end {
                let before = Instant::now();

                NSRunLoop::currentRunLoop()
                    .runUntilDate(&NSDate::dateWithTimeIntervalSinceNow(0.005));
                self.window.cx.advance_clock(before.elapsed());
                self.window.cx.run_until_parked();
            }
        }

        /// Waits for this to be so, and gives how it was when it was.
        #[track_caller]
        fn until(&mut self, source: &str) {
            let end = Instant::now() + Duration::from_secs(5);

            while self.ask(source) != true {
                assert!(
                    Instant::now() < end,
                    "{source}: {} {} {}",
                    self.ask("seen"),
                    self.ask("inside.state()"),
                    self.ask("inside.progress()"),
                );
                self.wait(10);
            }
        }

        /// What was seen since this was last asked.
        fn seen(&mut self) -> Json {
            self.ask("seen.splice(0)")
        }

        fn position(&mut self) -> f64 {
            self.ask("inside.progress().position").as_f64().unwrap()
        }
    }

    fn serde(text: &str) -> Json {
        text.parse().unwrap()
    }

    /// Counts the tracks that play to their end, whoever has them.
    fn ends() -> Arc<AtomicUsize> {
        let ends = Arc::new(AtomicUsize::new(0));
        let block = RcBlock::new({
            let ends = ends.clone();

            move |_: NonNull<NSNotification>| {
                ends.fetch_add(1, Ordering::Relaxed);
            }
        });

        // It listens until the test is over.
        unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(AVPlayerItemDidPlayToEndTimeNotification),
                None,
                None,
                &block,
            );
        }
        ends
    }

    const DONE: &str = "!inside.state().playing";

    fn tracks_follow_each_other_and_start_again_after_the_end(app: &mut App) {
        app.run("open(['a.wav', 'b.wav'])");
        app.wait(200);
        assert_eq!(app.seen(), json!(["stops a.wav"]));

        let started = Instant::now();

        app.run("player.play()");
        app.until(DONE);
        // Two of 0.4 s, with no more between them than it takes to start.
        assert!(started.elapsed() < Duration::from_millis(1300));
        assert_eq!(
            app.seen(),
            json!(["plays a.wav", "plays b.wav", "stops b.wav"])
        );
        assert_eq!(
            app.ask("inside.progress()"),
            json!({ "buffered": 0.4, "duration": 0.4, "position": 0.4 })
        );
        app.run("player.play()");
        app.until("inside.state().track.id.endsWith('b.wav')");
        assert_eq!(app.seen(), json!(["plays a.wav", "plays b.wav"]));
        // At the end `next` stops, and at the start `previous` goes no further.
        app.run("player.next()");
        assert_eq!(app.seen(), json!(["stops b.wav"]));
        // What was added since is what comes, and not all of it again.
        app.run("open(['a.wav']); player.play()");
        app.until(DONE);
        app.run("set(['a.wav', 'b.wav']); player.play()");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "stops a.wav",
                "plays a.wav",
                "stops a.wav",
                "plays b.wav",
                "stops b.wav"
            ])
        );
        app.run("open(['long.wav', 'a.wav']); player.play()");
        app.wait(200);
        app.run("player.seekTo(5); player.previous(); player.previous()");
        app.wait(100);
        assert!(app.position() < 1.);
        app.run("player.next()");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "stops long.wav",
                "plays long.wav",
                "plays a.wav",
                "stops a.wav"
            ])
        );
    }

    fn a_track_that_fails_is_told_of_and_left(app: &mut App) {
        app.run("open(['a.wav', 'missing.wav', 'broken.mp3', 'b.wav']); player.play()");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "stops a.wav",
                "plays a.wav",
                "plays missing.wav",
                "plays missing.wav notFound",
                "plays broken.mp3 notFound",
                "plays broken.mp3 decode",
                "plays b.wav decode",
                "plays b.wav",
                "stops b.wav",
            ])
        );
        // None can be played, and it does not go round for good.
        app.run("open(['missing.wav', 'broken.mp3']); player.setRepeat('all'); player.play()");
        app.until(DONE);
        assert_eq!(app.ask("inside.state().error.code"), "decode");
        assert!(
            app.ask("inside.state().error.message")
                .as_str()
                .unwrap()
                .contains("broken.mp3")
        );
        app.run("open(['video.mkv']); player.play()");
        app.until(DONE);
        assert_eq!(app.ask("inside.state().error.code"), "unsupported");

        // One server that takes its time, and then refuses or has none. And one that is not there.
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let slow = server.local_addr().unwrap();

        std::thread::spawn(move || {
            for stream in server.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 9];
                let _ = stream.read_exact(&mut asked);
                let status = if &asked == b"GET /gone" {
                    "404 Not Found"
                } else {
                    "403 Forbidden"
                };

                std::thread::sleep(Duration::from_millis(400));
                let _ = stream.write_all(
                    format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\n\r\n").as_bytes(),
                );
            }
        });
        app.run(&format!("open(['http://{slow}/a.mp3']); player.play()"));
        app.until("inside.state().buffering");
        app.until(DONE);
        assert_eq!(app.ask("inside.state().error.code"), "network");
        assert_eq!(app.ask("inside.state().buffering"), false);

        for (url, code) in [
            ("http://127.0.0.1:9/a.mp3".to_owned(), "network"),
            (format!("http://{slow}/gone.mp3"), "notFound"),
            ("http://no such host/a.mp3".to_owned(), "notFound"),
        ] {
            app.run(&format!("open([{url:?}]); player.play()"));
            app.until(DONE);
            assert_eq!(app.ask("inside.state().error.code"), code, "{url}");
        }

        // Each time it is told to play, it tries again.
        std::fs::write(app.folder.join("late.wav"), silence(0.3)).unwrap();
        app.run("open(['later.wav']); player.play()");
        app.until(DONE);
        std::fs::rename(app.folder.join("late.wav"), app.folder.join("later.wav")).unwrap();
        app.seen();
        app.run("player.play()");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "plays later.wav notFound",
                "plays later.wav",
                "stops later.wav"
            ])
        );

        // So does one that failed before its turn, whether it is gone to or comes by itself.
        for (name, go) in [("one.wav", ""), ("two.wav", "; player.next()")] {
            app.run(&format!("open(['a.wav', '{name}'])"));
            app.wait(100);
            std::fs::write(app.folder.join(name), silence(0.3)).unwrap();
            app.run(&format!("player.play(){go}"));
            app.until(DONE);
            assert_eq!(
                app.ask("[inside.state().error ?? null, inside.state().track.id.slice(-7)]"),
                json!([Json::Null, name])
            );
        }
    }

    fn a_player_that_loads_does_not_hurry_another(app: &mut App) {
        // It takes a connection, and says nothing.
        let server = TcpListener::bind("127.0.0.1:0").unwrap();

        app.run(&format!(
            "open(['http://{}/a.mp3']); globalThis.other = inside; inside = undefined;
             open(['long.wav']); globalThis.ticks = 0; inside.watch(() => ticks++); player.play()",
            server.local_addr().unwrap()
        ));
        app.until("inside.progress().position > 0.1");
        app.run("ticks = 0");
        app.wait(1500);

        let ticks = app.ask("ticks").as_u64().unwrap();

        assert!((2..9).contains(&ticks), "{ticks}");
        app.run("other.release()");
    }

    fn the_system_shows_the_one_that_started_a_title_last(app: &mut App) {
        let shown = || SHOWN.lock().unwrap().clone();

        app.run(
            "globalThis.titled = (name) => ({ src: FOLDER + name, title: name });
             open([]); player.setQueue([titled('long.wav'), FOLDER + 'b.wav']);
             globalThis.other = inside; inside = undefined; other.player.play()",
        );
        app.wait(100);
        assert_eq!(shown(), "long.wav");
        app.run("other.player.pause()");
        app.wait(100);
        assert_eq!(shown(), "long.wav");

        // It plays already as its first title comes.
        app.run(
            "open([]); player.setQueue([FOLDER + 'a.wav', titled('c.wav')]);
             player.setRepeat('all'); player.play()",
        );
        app.wait(100);
        assert_eq!(shown(), "long.wav");
        app.until("inside.state().track.title === 'c.wav'");
        app.wait(50);
        assert_eq!(shown(), "c.wav");
        app.run("player.setQueue({ src: FOLDER + 'long.wav', title: 'music' })");

        // The other takes it, and gives it back as it goes on to what has no title, and as it goes.
        for leave in ["other.player.next()", "other.release()"] {
            app.run("other.player.skipTo(FOLDER + 'long.wav'); other.player.play()");
            app.wait(100);
            assert_eq!(shown(), "long.wav");
            app.run(leave);
            app.wait(100);
            assert_eq!(shown(), "music", "{leave}");
        }

        app.run("player.pause(); inside.release()");
        assert_eq!(shown(), Json::Null);
    }

    fn another_queue_leaves_the_track_that_plays_as_it_is(app: &mut App) {
        app.run("open(['long.wav', 'a.wav']); inside.watch(() => {}); player.play()");
        app.until("inside.progress().position > 0.3");

        let (at, before) = (Instant::now(), app.position());

        app.run("set(['b.wav', 'long.wav', 'c.wav'])");
        app.wait(400);

        let gap = app.position() - before - at.elapsed().as_secs_f64();

        assert!((-0.3..0.1).contains(&gap), "{gap}");
        // On to what is next now, and not what was.
        app.run("player.seekTo(19.8)");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "stops long.wav",
                "plays long.wav",
                "plays c.wav",
                "stops c.wav"
            ])
        );
        app.run("set(['a.wav'])");
        assert_eq!(app.seen(), json!(["stops a.wav"]));
        app.run("player.play()");
        app.wait(200);
        app.run("set(['b.wav'])");
        app.wait(100);
        app.run("set([])");
        assert_eq!(app.ask("inside.state().playing"), false);
        assert_eq!(app.ask("inside.state().track ?? null"), Json::Null);
    }

    fn it_goes_round_and_through_what_is_shorter_than_a_look(app: &mut App) {
        app.run(
            "open(['a.wav', 'b.wav']); globalThis.turns = 0; player.setRepeat('one');
             inside.watch(() => { turns += inside.progress().position === 0 }); player.play()",
        );
        app.until("turns >= 3");
        assert_eq!(app.seen(), json!(["stops a.wav", "plays a.wav"]));
        app.run("player.setRepeat('all'); player.next()");
        app.until("inside.state().track.id.endsWith('a.wav')");
        assert_eq!(
            app.seen(),
            json!(["plays a.wav", "plays b.wav", "plays a.wav"])
        );
        app.run("open(['click.wav', 'click.wav', 'click.wav', 'click.wav']); player.play()");
        app.until(DONE);
        assert_eq!(
            app.seen(),
            json!([
                "stops click.wav",
                "plays click.wav",
                "plays click.wav#2",
                "plays click.wav#3",
                "plays click.wav#4",
                "stops click.wav#4",
            ])
        );
    }

    fn it_goes_to_a_place_while_it_is_paused(app: &mut App) {
        app.run("open(['long.wav', 'a.wav']); inside.watch(() => {})");
        app.until("inside.progress().duration === 20");
        app.run("player.seekTo(12); player.setPlaybackRate(2)");
        assert_eq!(app.position(), 12.);
        app.wait(300);
        assert_eq!(app.position(), 12.);
        // It is not started by a rate, and has the rate when it starts.
        app.run("player.play()");
        app.until("inside.progress().position > 12");

        let (at, before) = (Instant::now(), app.position());

        app.wait(600);

        let speed = (app.position() - before) / at.elapsed().as_secs_f64();

        assert!((1.2..2.8).contains(&speed), "{speed}");
        app.run("player.pause()");
        app.wait(100);

        let paused = app.position();

        app.wait(300);
        assert_eq!(app.position(), paused);
        // It comes back where it was, and does not play.
        app.run("player.play(); inside.release()");
        app.run("inside.attach()");
        app.wait(300);
        assert_eq!(app.ask("inside.state().playing"), false);
        assert!((app.position() - paused).abs() < 0.3);
        // Nothing is known of how long it is yet, and past the end is the end.
        app.run("open(['a.wav']); player.seekTo(1e300); player.play()");
        app.until(DONE);
    }

    fn a_reload_stops_it(app: &mut App) {
        let ends = ends();

        app.run("open(['a.wav']); player.play()");
        app.until(DONE);
        assert_eq!(ends.load(Ordering::Relaxed), 1);
        app.run("player.play()");
        app.wait(200);
        app.window.reload(json!([
            ["create", 1, "window"],
            ["props", 1, {}],
            ["append", 0, 1],
        ]));
        app.wait(1000);
        assert_eq!(ends.load(Ordering::Relaxed), 1);
    }

    /// What is checked, and how.
    type Check = (&'static str, fn(&mut App));

    pub fn main() {
        let mut app = App::new();
        let checks: [Check; 8] = [
            (
                "tracks follow each other and start again after the end",
                tracks_follow_each_other_and_start_again_after_the_end,
            ),
            (
                "a track that fails is told of and left",
                a_track_that_fails_is_told_of_and_left,
            ),
            (
                "another queue leaves the track that plays as it is",
                another_queue_leaves_the_track_that_plays_as_it_is,
            ),
            (
                "it goes round, and through what is shorter than a look",
                it_goes_round_and_through_what_is_shorter_than_a_look,
            ),
            (
                "it goes to a place while it is paused",
                it_goes_to_a_place_while_it_is_paused,
            ),
            (
                "a player that loads does not hurry another",
                a_player_that_loads_does_not_hurry_another,
            ),
            (
                "the system shows the one that started a title last",
                the_system_shows_the_one_that_started_a_title_last,
            ),
            ("a reload stops it", a_reload_stops_it),
        ];

        for (name, check) in checks {
            let started = Instant::now();

            check(&mut app);
            println!("{name}: ok, {:.1} s", started.elapsed().as_secs_f64());
        }

        std::fs::remove_dir_all(&app.folder).unwrap();
    }
}
