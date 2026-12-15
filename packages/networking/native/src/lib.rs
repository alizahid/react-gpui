//! The Rust half of `@react-gpui/networking`: requests, sockets and the blobs both pass
//! along. Its JavaScript half is React Native's and Expo's classes, which call this where
//! they would call their own native modules.

mod blob;
mod fetch;
mod socket;

use std::{path::PathBuf, rc::Rc, sync::Arc};

use base64::{Engine, engine::general_purpose::STANDARD};
use react_gpui::{Context, Events, Json, Module, Reply, gpui::App, json};
use tokio::sync::mpsc::UnboundedReceiver;

struct Networking {
    /// The folder the app's bundle is in, which a relative path to a file starts at.
    root: PathBuf,
    /// Gone when the app is, which is how what still listens for it knows to stop.
    alive: Rc<()>,
}

impl Networking {
    /// Tells JavaScript of each `[name, payload]` as it comes. An app that was reloaded stops
    /// listening, which closes its socket.
    fn follow(&self, cx: &mut App, events: Events, mut heard: UnboundedReceiver<Json>) {
        let alive = Rc::downgrade(&self.alive);

        cx.spawn(async move |cx| {
            while let Some(event) = heard.recv().await
                && alive.upgrade().is_some()
            {
                cx.update(|cx| {
                    events.emit(cx, event[0].as_str().unwrap_or_default(), event[1].clone());
                });
            }
        })
        .detach();
    }
}

impl Module for Networking {
    fn name(&self) -> &'static str {
        "networking"
    }

    /// GPUI fetches what it loads by URL, such as an `<Image>`, with the client `fetch` uses.
    fn start(&mut self, cx: &mut App) {
        cx.set_http_client(Arc::new(fetch::Client));
    }

    fn call(&mut self, method: &str, payload: Json) -> Result<Json, String> {
        let text = |value: &Json| value.as_str().unwrap_or_default().to_owned();
        let kind = |path: &PathBuf| mime_guess::from_path(path).first_raw().unwrap_or_default();

        match method {
            "socketSend" => socket::send(&payload),
            "socketClose" => socket::close(&payload),
            "socketBlobs" => socket::blobs(&payload),
            "abort" => fetch::abort(payload.as_u64().unwrap_or(0)),
            "blobRelease" => blob::release(&text(&payload)),
            "blobCreate" => {
                if let Err(error) = blob::create(&text(&payload["blobId"]), &payload["parts"]) {
                    eprintln!("[networking] a blob could not be made: {error}");
                }
            }
            "fileInfo" => {
                let path = self.root.join(text(&payload));
                let found = std::fs::metadata(&path)
                    .ok()
                    .filter(|found| found.is_file());

                return Ok(json!({
                    "exists": found.is_some(),
                    "size": found.map_or(0, |found| found.len()),
                    "type": kind(&path),
                }));
            }
            "blobFile" => {
                let path = self.root.join(text(&payload["path"]));
                let size = std::fs::metadata(&path).map_or(0, |found| found.len());
                let kind = kind(&path);

                blob::file(&text(&payload["blobId"]), path);

                return Ok(json!({ "size": size, "type": kind }));
            }
            // Bytes that JavaScript has, an answer's that it read as a stream for one.
            "blobKeep" => {
                let bytes = STANDARD.decode(text(&payload)).unwrap_or_default();

                return Ok(json!(blob::keep(bytes)));
            }
            "blobRead" => {
                let data = &payload["data"];
                let read = blob::find(data).and_then(|slice| slice.read());

                return Ok(match (read, payload["as"].as_str()) {
                    (Err(error), _) => json!({ "error": error }),
                    (Ok(bytes), Some("url")) => {
                        let kind = data["type"].as_str().filter(|kind| !kind.is_empty());

                        json!({ "text": format!(
                            "data:{};base64,{}",
                            kind.unwrap_or("application/octet-stream"),
                            STANDARD.encode(bytes)
                        ) })
                    }
                    (Ok(bytes), _) => json!({ "text": String::from_utf8_lossy(&bytes) }),
                });
            }
            _ => return Err(format!("networking has no {method}")),
        }

        Ok(Json::Null)
    }

    /// A request or a socket, which is heard of by its events from here on.
    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        let heard = match method {
            "fetch" => fetch::run(payload, self.root.clone()),
            "socketConnect" => socket::connect(payload),
            _ => return reply.send(cx, self.call(method, payload)),
        };

        self.follow(cx, reply.events(), heard);
        reply.send(cx, Ok(Json::Null));
    }
}

/// The network, for the app the host is for.
pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(Networking {
        root: context.root.clone(),
        alive: Rc::new(()),
    })
}
