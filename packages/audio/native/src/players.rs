//! The module: the players JavaScript has made, and the one task that looks at them for as long as
//! one plays or loads.

use std::{
    cell::RefCell,
    collections::BTreeMap,
    path::{Path, PathBuf},
    rc::{Rc, Weak},
};

use async_channel::Sender;
use objc2::MainThreadMarker;
use react_gpui::{
    Events, Json, Module, Reply,
    gpui::{App, Task},
    json,
};

use crate::{
    now_playing::{self, NowPlaying},
    player::Player,
    sounds::Sounds,
};

pub struct Audio {
    players: Rc<RefCell<Players>>,
    sounds: Sounds,
}

#[derive(Default)]
struct Players {
    root: PathBuf,
    players: BTreeMap<u64, Player>,
    now_playing: Option<NowPlaying>,
    /// Where the media keys send what they ask, from the first time there is a title.
    keys: Option<Sender<Json>>,
    /// The next look at them. It is not taken if this goes before.
    look: Option<Task<()>>,
}

impl Audio {
    pub fn new(root: &Path) -> Self {
        Self {
            players: Rc::new(RefCell::new(Players {
                root: root.to_owned(),
                ..Players::default()
            })),
            sounds: Sounds::new(root.to_owned()),
        }
    }
}

impl Module for Audio {
    fn name(&self) -> &'static str {
        "audio"
    }

    fn call(&mut self, method: &str, payload: Json) -> Result<Json, String> {
        match method {
            "sound" => {
                let volume = payload["volume"].as_f64().unwrap_or_default();

                self.sounds
                    .play(payload["src"].as_str().unwrap_or_default(), volume as f32);
                Ok(Json::Null)
            }
            "position" => Ok(self
                .players
                .borrow()
                .players
                .get(&payload["id"].as_u64().unwrap_or_default())
                .and_then(|player| player.position(payload["turn"].as_u64()))
                .into()),
            _ => Err(format!("audio has no {method}")),
        }
    }

    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        let id = payload["id"].as_u64().unwrap_or_default();
        let answer = match method {
            "set" => set(&self.players, id, &payload, &reply.events(), cx),
            "release" => {
                let mut players = self.players.borrow_mut();

                players.players.remove(&id);

                if players
                    .now_playing
                    .take_if(|playing| playing.id == id)
                    .is_some()
                {
                    free(&players.players, &reply.events(), cx);
                }

                Ok(())
            }
            _ => Err(format!("audio has no {method}")),
        };

        reply.send(cx, answer.map(|()| Json::Null));
    }
}

fn tell(events: &Events, id: u64, news: Vec<Json>, cx: &mut App) {
    for mut event in news {
        event["id"] = id.into();
        events.emit(cx, "player", event);
    }
}

/// The system shows no player any more. One that still plays what it could show takes that over, as
/// JavaScript says again what it plays.
fn free(players: &BTreeMap<u64, Player>, events: &Events, cx: &mut App) {
    for (&id, player) in players.iter().filter(|(_, player)| player.titled) {
        let news = vec![json!({ "type": "free", "turn": player.turn })];

        tell(events, id, news, cx);
    }
}

/// Makes a player as JavaScript has it, and makes the player if it is new.
fn set(
    shared: &Rc<RefCell<Players>>,
    id: u64,
    wanted: &Json,
    events: &Events,
    cx: &mut App,
) -> Result<(), String> {
    let thread = MainThreadMarker::new().ok_or("this is not the main thread")?;
    let mut players = shared.borrow_mut();
    let Players {
        root,
        players: all,
        now_playing,
        keys,
        ..
    } = &mut *players;

    // With nothing to play there is nothing to make one for.
    if wanted["current"].is_null() && !all.contains_key(&id) {
        return Ok(());
    }

    let player = all.entry(id).or_insert_with(|| Player::new(thread));

    tell(events, id, player.set(wanted, root, thread), cx);

    let track = &wanted["current"];
    let titled = track["title"].is_string();
    let shows = titled && player.playing();
    let before = std::mem::replace(&mut player.titled, shows);
    let mut left = false;

    if shows && (!before || now_playing.is_none()) {
        // The last one goes first, as it clears what the system shows.
        if now_playing.take_if(|playing| playing.id != id).is_some() || now_playing.is_none() {
            let keys = keys.get_or_insert_with(|| listen(events.clone(), cx));

            *now_playing = Some(NowPlaying::new(id, keys));
        }
    } else if !titled {
        left = now_playing.take_if(|playing| playing.id == id).is_some();
    }

    if let Some(playing) = now_playing.as_mut().filter(|playing| playing.id == id) {
        if let Some(src) = playing.track(track, wanted["hasNext"] == true) {
            picture(Rc::downgrade(shared), root.clone(), src, cx);
        }

        playing.show(player);
    }

    if left {
        free(all, events, cx);
    }

    players.wait(shared, events, cx);
    Ok(())
}

impl Players {
    /// Looks at them again when one of them is due, and so on until none is.
    fn wait(&mut self, shared: &Rc<RefCell<Self>>, events: &Events, cx: &App) {
        let due = self.players.values().filter_map(Player::due).min();
        let shared = Rc::downgrade(shared);
        let events = events.clone();

        self.look = due.map(|due| {
            cx.spawn(async move |cx| {
                cx.background_executor().timer(due).await;
                cx.update(|cx| {
                    if let Some(shared) = shared.upgrade() {
                        let mut players = shared.borrow_mut();

                        players.look(&events, cx);
                        players.wait(&shared, &events, cx);
                    }
                });
            })
        });
    }

    fn look(&mut self, events: &Events, cx: &mut App) {
        for (&id, player) in &mut self.players {
            let (_, news) = player.news();

            tell(events, id, news, cx);

            if let Some(playing) = self.now_playing.as_mut().filter(|playing| playing.id == id) {
                playing.show(player);
            }
        }
    }
}

/// Passes on what the media keys ask, which may come on any thread. It ends with the module.
fn listen(events: Events, cx: &App) -> Sender<Json> {
    let (keys, asked) = async_channel::unbounded();

    cx.spawn(async move |cx| {
        while let Ok(event) = asked.recv().await {
            cx.update(|cx| events.emit(cx, "player", event));
        }
    })
    .detach();

    keys
}

/// Loads the picture of a track, and shows it if the track is still the one that plays.
fn picture(shared: Weak<RefCell<Players>>, root: PathBuf, src: String, cx: &App) {
    cx.spawn(async move |cx| {
        let bytes = cx
            .background_executor()
            .spawn({
                let src = src.clone();

                async move { now_playing::fetch(&root, &src) }
            })
            .await;
        let artwork = bytes.and_then(now_playing::artwork);

        if let Some(shared) = shared.upgrade()
            && let Players {
                players,
                now_playing: Some(playing),
                ..
            } = &mut *shared.borrow_mut()
            && playing.pictures(&src)
            && let (Some(artwork), Some(player)) = (artwork, players.get(&playing.id))
        {
            playing.picture(artwork);
            playing.show(player);
        }
    })
    .detach();
}
