//! The host half of React Native's `WebSocket`. A socket is opened as its native module would
//! be told to open one, and what comes over it goes back as the events that module sends,
//! each as `[name, { id, ... }]`. Sockets share the runtime that requests are made on.
// ponytail: a reload leaves the old app's sockets open until each next hears something, when
// it finds nobody listening and closes. Close them with the engine if a quiet one matters.

use std::{
    collections::HashMap,
    pin::pin,
    sync::{LazyLock, Mutex},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::{
    SinkExt, StreamExt,
    future::{Either, select},
};
use serde_json::{Value as Json, json};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{
        Message,
        client::IntoClientRequest,
        http::{
            HeaderName, HeaderValue,
            header::{SEC_WEBSOCKET_PROTOCOL, USER_AGENT},
        },
        protocol::CloseFrame,
    },
};

use crate::{blob, fetch::RUNTIME};

/// A socket that closed with no word of why, which is all there is to say of one that was
/// closed before it opened or whose other end went quiet.
const ABNORMAL: u16 = 1006;

/// How long the other end has to agree that a socket is closed.
const FAREWELL: Duration = Duration::from_secs(5);

enum Order {
    Send(Message),
    Close(u16, String),
}

struct Socket {
    orders: UnboundedSender<Order>,
    /// Whether what comes that is not text is kept here as a blob, not given as its bytes.
    blobs: bool,
}

/// The open sockets, by the id JavaScript has for each.
static SOCKETS: LazyLock<Mutex<HashMap<u64, Socket>>> = LazyLock::new(Mutex::default);

/// Opens `{ socketId, url, protocols, headers }` and gives its events. They end with the
/// socket: closed, or failed.
pub fn connect(request: Json) -> UnboundedReceiver<Json> {
    let (events, heard) = unbounded_channel();
    let (orders, ordered) = unbounded_channel();
    let id = request["socketId"].as_u64().unwrap_or(0);

    // It is listed before it opens, since JavaScript may close it at once.
    SOCKETS.lock().unwrap().insert(
        id,
        Socket {
            orders,
            blobs: false,
        },
    );
    RUNTIME.spawn(async move {
        let end = run(&request, id, &events, ordered).await;

        // Only if it is still this one: a reloaded app counts its sockets from the start again,
        // and may have one of the same id by now.
        let mut sockets = SOCKETS.lock().unwrap();

        if sockets
            .get(&id)
            .is_some_and(|socket| socket.orders.is_closed())
        {
            sockets.remove(&id);
        }

        drop(sockets);

        // Nobody listens once the app that asked has gone.
        let _ = events.send(match end {
            Ok((code, reason)) => {
                json!(["websocketClosed", { "id": id, "code": code, "reason": reason }])
            }
            Err(message) => json!(["websocketFailed", { "id": id, "message": message }]),
        });
    });

    heard
}

/// A socket from open to closed. It gives the code and reason it closed with, or why it
/// failed.
async fn run(
    request: &Json,
    id: u64,
    events: &UnboundedSender<Json>,
    mut ordered: UnboundedReceiver<Order>,
) -> Result<(u16, String), String> {
    let mut ask = with_path(request["url"].as_str().unwrap_or_default())
        .into_client_request()
        .map_err(|error| error.to_string())?;
    let protocols: Vec<&str> = request["protocols"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .collect();
    let protocols = (!protocols.is_empty()).then(|| json!(protocols.join(", ")));
    let named = [
        (
            USER_AGENT.as_str(),
            &json!(concat!("react-gpui/", env!("CARGO_PKG_VERSION"))),
        ),
        (
            SEC_WEBSOCKET_PROTOCOL.as_str(),
            protocols.as_ref().unwrap_or(&Json::Null),
        ),
    ];
    let given = request["headers"].as_object().into_iter().flatten();

    // The app's own headers come last, so that one of them takes the place of ours.
    for (name, value) in named
        .into_iter()
        .chain(given.map(|(name, value)| (name.as_str(), value)))
    {
        let Some(value) = value.as_str() else {
            continue;
        };

        ask.headers_mut().insert(
            HeaderName::from_bytes(name.as_bytes()).map_err(|error| error.to_string())?,
            HeaderValue::from_str(value).map_err(|error| error.to_string())?,
        );
    }

    // Until it opens the only order there can be is to close, which leaves it unopened.
    let (socket, answer) = match select(pin!(connect_async(ask)), pin!(ordered.recv())).await {
        Either::Left((opened, _)) => opened.map_err(|error| error.to_string())?,
        Either::Right(_) => return Ok((ABNORMAL, String::new())),
    };
    let protocol = answer
        .headers()
        .get(SEC_WEBSOCKET_PROTOCOL)
        .and_then(|protocol| protocol.to_str().ok())
        .unwrap_or_default();
    let tell = |event: Json| {
        events
            .send(event)
            .map_err(|_| "nobody is listening".to_owned())
    };

    tell(json!(["websocketOpen", { "id": id, "protocol": protocol }]))?;

    let (mut write, mut read) = socket.split();

    loop {
        let message = match select(pin!(ordered.recv()), read.next()).await {
            Either::Left((Some(Order::Send(message)), _)) => {
                write
                    .send(message)
                    .await
                    .map_err(|error| error.to_string())?;

                continue;
            }
            // Closed by this end, or left behind by an app that has gone. The other end is
            // told, and given a while to say so too: what it says is how the socket closed.
            Either::Left((order, _)) => {
                let (code, reason) = match order {
                    Some(Order::Close(code, reason)) => (code, reason),
                    _ => (1001, String::new()),
                };
                let farewell = Message::Close(Some(CloseFrame {
                    code: code.into(),
                    reason: reason.into(),
                }));

                write
                    .send(farewell)
                    .await
                    .map_err(|error| error.to_string())?;

                let agreed = tokio::time::timeout(FAREWELL, async {
                    while let Some(Ok(message)) = read.next().await {
                        if let Message::Close(frame) = message {
                            return Some(said(frame));
                        }
                    }

                    None
                });

                return Ok(agreed
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or((ABNORMAL, String::new())));
            }
            Either::Right((message, _)) => message,
        };

        let data = match message {
            Some(Ok(Message::Text(text))) => json!({ "type": "text", "data": text.as_str() }),
            Some(Ok(Message::Binary(bytes))) => {
                if SOCKETS
                    .lock()
                    .unwrap()
                    .get(&id)
                    .is_some_and(|socket| socket.blobs)
                {
                    let size = bytes.len();

                    json!({
                        "type": "blob",
                        "data": { "blobId": blob::keep(bytes.into()), "offset": 0, "size": size },
                    })
                } else {
                    json!({ "type": "binary", "data": STANDARD.encode(&bytes) })
                }
            }
            // Closed by the other end. It is answered as the stream ends, which is next.
            Some(Ok(Message::Close(frame))) => {
                let _ = write.close().await;

                return Ok(said(frame));
            }
            // A ping is answered without being asked.
            Some(Ok(_)) => continue,
            // Lost once it was open. The web says only that it closed, abnormally: an `error`
            // first would have libraries give up where they would have connected again.
            Some(Err(_)) => return Ok((ABNORMAL, String::new())),
            None => return Ok((ABNORMAL, String::new())),
        };
        let mut event = data;

        event["id"] = json!(id);
        tell(json!(["websocketMessage", event]))?;
    }
}

/// An address with a query and no path, `ws://host?a=1`, is given the path `/`. The request
/// would otherwise ask for `?a=1`, which no server takes.
fn with_path(url: &str) -> String {
    let host = url.find("://").map_or(0, |found| found + 3);

    match url[host..].find(['/', '?', '#']) {
        Some(end) if url[host + end..].starts_with('?') => {
            let (before, query) = url.split_at(host + end);

            format!("{before}/{query}")
        }
        _ => url.to_owned(),
    }
}

/// The code and reason in a closing frame. One with neither has the code the standard gives
/// for that.
fn said(frame: Option<CloseFrame>) -> (u16, String) {
    frame.map_or((1005, String::new()), |frame| {
        (frame.code.into(), frame.reason.as_str().to_owned())
    })
}

/// Sends `{ socketId }` with one of `text`, `base64`, `blob` or `ping`.
pub fn send(payload: &Json) {
    let message = if let Some(text) = payload["text"].as_str() {
        Ok(Message::text(text))
    } else if let Some(bytes) = payload["base64"].as_str() {
        STANDARD
            .decode(bytes)
            .map(Message::binary)
            .map_err(|error| error.to_string())
    } else if payload["blob"].is_object() {
        blob::find(&payload["blob"])
            .and_then(|slice| slice.read())
            .map(Message::binary)
    } else {
        Ok(Message::Ping(Default::default()))
    };

    match message {
        Ok(message) => order(payload, Order::Send(message)),
        Err(error) => eprintln!("[host] a message could not be sent over a socket: {error}"),
    }
}

/// Closes `{ socketId, code, reason }`.
pub fn close(payload: &Json) {
    let code = payload["code"].as_u64().unwrap_or(1000) as u16;
    let reason = payload["reason"].as_str().unwrap_or_default().to_owned();

    order(payload, Order::Close(code, reason));
}

/// Has what comes over `{ socketId }` that is not text kept as blobs, or stops: `{ on }`.
pub fn blobs(payload: &Json) {
    if let Some(socket) = SOCKETS.lock().unwrap().get_mut(&socket(payload)) {
        socket.blobs = payload["on"].as_bool().unwrap_or(false);
    }
}

fn socket(payload: &Json) -> u64 {
    payload["socketId"].as_u64().unwrap_or(0)
}

/// A socket that has closed is not there to be told, which is no fault of the app's.
fn order(payload: &Json, order: Order) {
    if let Some(socket) = SOCKETS.lock().unwrap().get(&socket(payload)) {
        let _ = socket.orders.send(order);
    }
}

#[cfg(test)]
mod tests {
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_async;

    use super::*;

    #[test]
    fn a_query_gets_a_path() {
        assert_eq!(with_path("ws://a:1?b=/c"), "ws://a:1/?b=/c");
        assert_eq!(with_path("ws://a:1/p?b"), "ws://a:1/p?b");
        assert_eq!(with_path("ws://a:1"), "ws://a:1");
    }

    #[test]
    fn a_socket_says_what_it_hears_and_closes_as_the_other_end_agrees() {
        // The other end says back whatever it is told.
        let port = RUNTIME.block_on(async {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();

            tokio::spawn(async move {
                let (stream, _) = listener.accept().await.unwrap();
                let mut socket = accept_async(stream).await.unwrap();

                while let Some(Ok(message)) = socket.next().await {
                    if message.is_text() || message.is_binary() {
                        socket.send(message).await.unwrap();
                    }
                }
            });

            port
        });
        let url = format!("ws://127.0.0.1:{port}");
        let mut events = connect(json!({ "socketId": 7, "url": url }));
        let mut next = || events.blocking_recv().unwrap();

        assert_eq!(
            next(),
            json!(["websocketOpen", { "id": 7, "protocol": "" }])
        );

        send(&json!({ "socketId": 7, "text": "héllo" }));
        assert_eq!(
            next(),
            json!(["websocketMessage", { "id": 7, "type": "text", "data": "héllo" }])
        );

        send(&json!({ "socketId": 7, "base64": "/wA=" }));
        assert_eq!(
            next(),
            json!(["websocketMessage", { "id": 7, "type": "binary", "data": "/wA=" }])
        );

        blobs(&json!({ "socketId": 7, "on": true }));
        send(&json!({ "socketId": 7, "base64": "/wA=" }));

        let kept = next();

        assert_eq!(kept[1]["type"], "blob");
        assert_eq!(
            blob::find(&kept[1]["data"]).unwrap().read(),
            Ok(vec![255, 0])
        );

        // A blob goes over as its bytes.
        send(&json!({ "socketId": 7, "blob": kept[1]["data"] }));
        assert_eq!(next()[1]["data"]["size"], 2);

        close(&json!({ "socketId": 7, "code": 4001, "reason": "done" }));
        assert_eq!(
            next(),
            json!(["websocketClosed", { "id": 7, "code": 4001, "reason": "done" }])
        );
        assert!(events.blocking_recv().is_none());
        assert!(!SOCKETS.lock().unwrap().contains_key(&7));
    }

    #[test]
    fn a_socket_that_cannot_open_fails_and_one_closed_first_never_opens() {
        let mut events = connect(json!({ "socketId": 8, "url": "ws://127.0.0.1:1" }));

        assert_eq!(events.blocking_recv().unwrap()[0], "websocketFailed");

        // This one is heard but never answered, so it stays unopened until it is closed.
        let deaf = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("ws://{}", deaf.local_addr().unwrap());
        let mut events = connect(json!({ "socketId": 9, "url": url }));

        close(&json!({ "socketId": 9 }));

        assert_eq!(
            events.blocking_recv().unwrap(),
            json!(["websocketClosed", { "id": 9, "code": 1006, "reason": "" }])
        );
    }
}
