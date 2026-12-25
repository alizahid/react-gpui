//! The host half of React Native's networking, which its `XMLHttpRequest` in JavaScript is
//! written against. A request comes as its native module would be given one, and what becomes
//! of it goes back as the events that module sends. Requests run on a Tokio runtime of their
//! own, through one client that keeps its connections open and speaks HTTP/2 where the server
//! does.

use std::{
    collections::HashMap,
    error::Error,
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use hyper_util::client::proxy::matcher::Matcher;
use react_gpui::gpui::{
    self,
    http_client::{AsyncBody, HttpClient, Request, Response, Url, http::HeaderValue},
};
use reqwest::{
    Method, Proxy,
    cookie::Jar,
    header::{CONTENT_LENGTH, CONTENT_TYPE},
    multipart::{Form, Part},
    redirect::Policy,
};
use serde_json::{Map, Value as Json, json};
use tokio::{
    runtime::Runtime,
    sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel},
    task::AbortHandle,
};

use crate::blob;

pub(crate) static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("network")
        .enable_all()
        .build()
        .expect("the runtime that requests are made on could not start")
});

/// The cookies servers have set, which are kept until the app quits and never written down.
static JAR: LazyLock<Arc<Jar>> = LazyLock::new(Arc::default);

/// The hosts that macOS's settings say to reach without the proxy, which hyper-util leaves out.
/// It reads Windows's itself, and Linux has them in the environment.
#[cfg(target_os = "macos")]
fn exceptions() -> Vec<String> {
    use system_configuration::{
        core_foundation::{
            array::CFArray,
            base::{CFType, TCFType},
            string::CFString,
        },
        dynamic_store::SCDynamicStoreBuilder,
        sys::schema_definitions::kSCPropNetProxiesExceptionsList,
    };

    SCDynamicStoreBuilder::new("react-gpui")
        .build()
        .and_then(|store| store.get_proxies())
        .and_then(|set| {
            // SAFETY: a constant of the system's.
            set.find(unsafe { kSCPropNetProxiesExceptionsList })?
                .downcast::<CFArray>()
        })
        .into_iter()
        .flat_map(|hosts| {
            hosts
                .iter()
                // SAFETY: what an array holds is an object, which this keeps for itself.
                .filter_map(|host| unsafe { CFType::wrap_under_get_rule(*host) }.downcast())
                .map(|host: CFString| host.to_string())
                .collect::<Vec<_>>()
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn exceptions() -> Vec<String> {
    Vec::new()
}

/// What `url` is reached through, if it is one that `set` has a proxy for and `except` does not
/// name. Nothing on this computer is reached through one, as in browsers.
fn proxy(url: &Url, set: &Matcher, except: &[String]) -> Option<Url> {
    let to = url.as_str().parse().ok()?;
    // hyper-util has `local` for `*.local`, and `169.254.0.0/16` for macOS's `169.254/16`.
    let except = except.iter().map(|host| match host.split_once('/') {
        Some((ip, bits)) if !ip.contains(':') => {
            let missing = 3_usize.saturating_sub(ip.matches('.').count());

            format!("{ip}{}/{bits}", ".0".repeat(missing))
        }
        _ => host.replace("*.", ""),
    });
    let direct = ["localhost", "127.0.0.0/8", "::1"]
        .map(String::from)
        .into_iter()
        .chain(except)
        .collect::<Vec<_>>()
        .join(",");

    Matcher::builder()
        .all("http://any")
        .no(direct)
        .build()
        .intercept(&to)?;

    let found = set.intercept(&to)?;
    let mut proxy = Url::parse(&found.uri().to_string()).ok()?;

    // One from the environment can have a name and a password, which reqwest looks for here.
    if let Some(auth) = found.basic_auth() {
        let auth = STANDARD
            .decode(auth.as_bytes().strip_prefix(b"Basic ")?)
            .ok()?;
        let (name, password) = std::str::from_utf8(&auth).ok()?.split_once(':')?;

        proxy.set_username(name).ok()?;
        proxy.set_password(Some(password)).ok()?;
    }

    Some(proxy)
}

/// A client for each way a request can ask to be made: with the cookies or without, and
/// following redirects or not, neither of which reqwest lets one request say for itself.
/// Each names itself, as a browser does and as some servers insist on. A request's own
/// `user-agent` header takes that one's place.
// ponytail: four clients keep four sets of connections open. Follow redirects here, one
// request at a time, if the ones that are not the usual kind ever need to share.
static CLIENTS: LazyLock<[reqwest::Client; 4]> = LazyLock::new(|| {
    [(false, false), (false, true), (true, false), (true, true)].map(|(cookies, follow)| {
        let mut builder = reqwest::Client::builder()
            .user_agent(concat!("react-gpui/", env!("CARGO_PKG_VERSION")))
            // Asked for each connection, since a laptop changes networks while an app is open.
            .proxy(Proxy::custom(|url| {
                proxy(url, &Matcher::from_system(), &exceptions())
            }));

        if cookies {
            builder = builder.cookie_provider(JAR.clone());
        }

        if !follow {
            builder = builder.redirect(Policy::none());
        }

        builder
            .build()
            .expect("the client that requests are made with could not start")
    })
});

fn client(cookies: bool, follow: bool) -> &'static reqwest::Client {
    &CLIENTS[usize::from(cookies) * 2 + usize::from(follow)]
}

/// The requests under way, by the id JavaScript has for each, so that one can be stopped.
static RUNNING: LazyLock<Mutex<HashMap<u64, AbortHandle>>> = LazyLock::new(Mutex::default);

/// Starts a request and gives the events of it, each as `[name, [id, ...]]`, as React Native's
/// `XMLHttpRequest` listens for them. They end when the request is over, or is stopped.
/// A relative path to a file starts at `root`.
pub fn run(request: Json, root: PathBuf) -> UnboundedReceiver<Json> {
    let (events, heard) = unbounded_channel();
    let id = request["requestId"].as_u64().unwrap_or(0);
    // Held until the request is listed, so that one over at once does not leave itself there.
    let mut running = RUNNING.lock().unwrap();
    let task = RUNTIME.spawn(async move {
        let tell = Tell { id, events };
        let work = send(&request, &root, &tell);
        let limit = request["timeout"].as_f64().filter(|limit| *limit > 0.0);
        let (error, late) = match limit {
            Some(limit) => {
                match tokio::time::timeout(Duration::from_secs_f64(limit / 1000.0), work).await {
                    Ok(done) => (done.err(), false),
                    Err(_) => (Some("The request timed out.".to_owned()), true),
                }
            }
            None => (work.await.err(), false),
        };

        RUNNING.lock().unwrap().remove(&id);
        tell.tell(
            "didCompleteNetworkResponse",
            json!([error.unwrap_or_default(), late]),
        );
    });

    running.insert(id, task.abort_handle());

    heard
}

/// Where a request's events go.
struct Tell {
    id: u64,
    events: UnboundedSender<Json>,
}

impl Tell {
    /// `rest` is what the event says after the request's id.
    fn tell(&self, name: &str, rest: Json) {
        let mut args = vec![json!(self.id)];

        args.extend(rest.as_array().into_iter().flatten().cloned());

        // Nobody listens once the app that asked has gone.
        let _ = self.events.send(json!([name, args]));
    }
}

/// Stops a request: the connection is dropped, not left to finish unheard.
pub fn abort(id: u64) {
    if let Some(task) = RUNNING.lock().unwrap().remove(&id) {
        task.abort();
    }
}

/// An error with what caused it, which reqwest's own message leaves out.
fn describe(error: impl Error) -> String {
    let mut out = error.to_string();
    let mut source = error.source();

    while let Some(cause) = source {
        out += &format!(": {cause}");
        source = cause.source();
    }

    out
}

/// What a body, or one part of a form, is made of.
enum Content {
    /// Sent from disk as it goes, never read whole.
    File(PathBuf),
    Bytes(Vec<u8>),
}

/// Reads a body as React Native describes one: `string`, `base64`, a file by its `uri`, or a
/// blob, which a part of a form has as `_data`.
fn content(value: &Json, root: &Path) -> Result<Content, String> {
    if let Some(text) = value["string"].as_str() {
        return Ok(Content::Bytes(text.into()));
    }

    if let Some(data) = value["base64"].as_str() {
        return STANDARD
            .decode(data)
            .map(Content::Bytes)
            .map_err(|error| error.to_string());
    }

    if let Some(uri) = value["uri"].as_str() {
        return Ok(Content::File(
            root.join(uri.strip_prefix("file://").unwrap_or(uri)),
        ));
    }

    let named = match &value["blob"] {
        Json::Null => &value["_data"],
        named => named,
    };
    let slice = blob::find(named)?;

    Ok(match slice.file() {
        Some(path) => Content::File(path.to_owned()),
        None => Content::Bytes(slice.read()?),
    })
}

/// One part of a form, under the name and type React Native's `FormData` gave it.
async fn part(value: &Json, root: &Path) -> Result<Part, String> {
    let mut part = match content(value, root)? {
        Content::File(path) => Part::file(&path)
            .await
            .map_err(|error| format!("{}: {error}", path.display()))?,
        Content::Bytes(bytes) => Part::bytes(bytes),
    };

    if let Some(name) = value["name"].as_str().or(value["_data"]["name"].as_str()) {
        part = part.file_name(name.to_owned());
    }

    let kind = value["headers"]["content-type"].as_str();

    if let Some(kind) = kind.filter(|kind| !kind.is_empty()) {
        part = part.mime_str(kind).map_err(describe)?;
    }

    Ok(part)
}

async fn send(request: &Json, root: &Path, tell: &Tell) -> Result<(), String> {
    let method = request["method"].as_str().unwrap_or("GET");
    // As `fetch` has them: cookies unless it says to leave them out, and a redirect followed
    // unless it says `error`, which refuses one, or `manual`, which gives it as the answer.
    let redirect = request["redirect"].as_str().unwrap_or("follow");
    let cookies = request["withCredentials"].as_bool().unwrap_or(true);
    let mut builder = client(cookies, redirect == "follow").request(
        Method::from_bytes(method.as_bytes()).map_err(describe)?,
        request["url"].as_str().unwrap_or_default(),
    );
    let mut typed = false;

    for (name, value) in request["headers"].as_object().into_iter().flatten() {
        if let Some(value) = value.as_str() {
            typed |= name.eq_ignore_ascii_case("content-type");
            builder = builder.header(name, value);
        }
    }

    let data = &request["data"];

    if let Some(parts) = data["formData"].as_array() {
        let mut form = Form::new();

        for entry in parts {
            let name = entry["fieldName"].as_str().unwrap_or_default().to_owned();

            form = form.part(name, part(entry, root).await?);
        }

        builder = builder.multipart(form);
    } else if !data.is_null() {
        // A blob says what it is, where the request did not.
        let kind = data["blob"]["type"].as_str().unwrap_or_default();

        if !(typed || kind.is_empty()) {
            builder = builder.header(CONTENT_TYPE, kind);
        }

        builder = match content(data, root)? {
            // Its length is said, since not every server takes a body that comes in pieces of
            // no known total.
            Content::File(path) => {
                let open = async {
                    let file = tokio::fs::File::open(&path).await?;
                    let length = file.metadata().await?.len();

                    std::io::Result::Ok((file, length))
                };
                let (file, length) = open
                    .await
                    .map_err(|error| format!("{}: {error}", path.display()))?;

                builder.header(CONTENT_LENGTH, length).body(file)
            }
            Content::Bytes(bytes) => builder.body(bytes),
        };
    }

    // A 404 is a response, not a failure, as in browsers.
    let mut response = builder.send().await.map_err(describe)?;
    let mut headers = Map::new();

    if redirect == "error" && response.status().is_redirection() {
        return Err("The request was redirected, which it was told to refuse.".to_owned());
    }

    for (name, value) in response.headers() {
        let Ok(value) = value.to_str() else { continue };

        // One that is sent twice is given once, as a list.
        match headers.get_mut(name.as_str()) {
            Some(Json::String(have)) => *have += &format!(", {value}"),
            _ => drop(headers.insert(name.as_str().to_owned(), value.into())),
        }
    }

    let kind = headers.get("content-type").cloned();

    tell.tell(
        "didReceiveNetworkResponse",
        json!([response.status().as_u16(), headers, response.url().as_str()]),
    );

    // What the answer is wanted as, and whether to say how it is coming along. Text that is
    // followed as it comes is given in pieces, and not again at the end.
    let wanted = request["responseType"].as_str().unwrap_or("text");
    let followed = request["incrementalUpdates"].as_bool().unwrap_or(false);
    let pieces = followed && wanted == "text";
    // Not React Native's: every piece as it comes and as it is, which is what fetch makes
    // the body's stream of.
    let stream = wanted == "stream";
    let length = response.content_length();
    let total = length.map_or(-1, |total| total as i64);
    // Room for all of it at once, where the server said how much is coming.
    let mut bytes = Vec::with_capacity(length.map_or(0, |length| length.min(LIMIT) as usize));
    let mut loaded = 0;

    while let Some(chunk) = response.chunk().await.map_err(describe)? {
        loaded += chunk.len();

        if stream {
            tell.tell(
                "didReceiveNetworkIncrementalData",
                json!([STANDARD.encode(&chunk), loaded, total]),
            );

            continue;
        }

        bytes.extend_from_slice(&chunk);

        if pieces {
            // Only whole characters go. The start of one that the chunk ended in waits for
            // the rest of it.
            let whole = match std::str::from_utf8(&bytes) {
                Err(error) if error.error_len().is_none() => error.valid_up_to(),
                _ => bytes.len(),
            };
            let text = String::from_utf8_lossy(&bytes[..whole]).into_owned();

            bytes.drain(..whole);
            tell.tell(
                "didReceiveNetworkIncrementalData",
                json!([text, loaded, total]),
            );
        } else if followed {
            tell.tell("didReceiveNetworkDataProgress", json!([loaded, total]));
        }
    }

    if stream || (pieces && bytes.is_empty()) {
        return Ok(());
    }

    let data = match wanted {
        "base64" => json!(STANDARD.encode(&bytes)),
        // Kept here, and read only if JavaScript reads it.
        "blob" => json!({
            "size": bytes.len(),
            "offset": 0,
            "type": kind,
            "blobId": blob::keep(bytes),
        }),
        _ if pieces => json!([String::from_utf8_lossy(&bytes), loaded, total]),
        _ => json!(String::from_utf8_lossy(&bytes)),
    };

    if pieces {
        tell.tell("didReceiveNetworkIncrementalData", data);
    } else {
        tell.tell("didReceiveNetworkData", json!([data]));
    }

    Ok(())
}

/// The most GPUI takes for an image. One byte more is read, so that it can tell and refuse.
const LIMIT: u64 = 32 * 1024 * 1024 + 1;

/// What GPUI fetches with, which it does for an `<Image>` whose `src` is a URL.
pub struct Client;

impl HttpClient for Client {
    fn user_agent(&self) -> Option<&HeaderValue> {
        None
    }

    fn proxy(&self) -> Option<&Url> {
        None
    }

    // ponytail: the request's body is dropped and the answer is read whole, which is all a GET
    // for an image needs. Pass the body on and stream the answer if GPUI ever sends more here.
    fn send(
        &self,
        request: Request<AsyncBody>,
    ) -> Pin<Box<dyn Future<Output = gpui::Result<Response<AsyncBody>>> + Send>> {
        let (parts, _) = request.into_parts();
        // GPUI polls this on its own threads, and the request needs Tokio's.
        let task = RUNTIME.spawn(async move {
            let mut response = client(true, true)
                .request(parts.method, parts.uri.to_string())
                .headers(parts.headers)
                .timeout(Duration::from_secs(60))
                .send()
                .await?;
            let mut answer = Response::builder().status(response.status());
            let mut bytes = Vec::new();

            if let Some(headers) = answer.headers_mut() {
                *headers = response.headers().clone();
            }

            while let Some(chunk) = response.chunk().await? {
                bytes.extend_from_slice(&chunk);

                if bytes.len() as u64 >= LIMIT {
                    bytes.truncate(LIMIT as usize);
                    break;
                }
            }

            // A 404 is an answer, which GPUI reports with its status.
            gpui::Result::Ok(answer.body(AsyncBody::from(bytes))?)
        });

        Box::pin(async move { task.await? })
    }
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    use super::*;

    #[test]
    fn a_stream_is_told_of_each_piece_as_it_comes() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", server.local_addr().unwrap());

        // Two pieces, which are not text, with a pause between them.
        thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut asked = [0; 1024];

            // Enough of the request to know that it was made.
            let _ = stream.read(&mut asked).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n3\r\none\r\n")
                .unwrap();
            stream.flush().unwrap();
            thread::sleep(Duration::from_millis(100));
            stream.write_all(b"2\r\n\xff\x00\r\n0\r\n\r\n").unwrap();
        });

        let mut events = run(
            json!({ "method": "GET", "requestId": 7, "responseType": "stream", "url": url }),
            PathBuf::new(),
        );
        let mut pieces = Vec::new();

        loop {
            let event = events.blocking_recv().unwrap();

            match event[0].as_str().unwrap() {
                "didReceiveNetworkResponse" => assert_eq!(event[1][1], 200),
                "didReceiveNetworkIncrementalData" => {
                    pieces.push(STANDARD.decode(event[1][1].as_str().unwrap()).unwrap());
                }
                "didCompleteNetworkResponse" => {
                    assert_eq!(event[1], json!([7, "", false]));

                    break;
                }
                other => panic!("{other} was not expected"),
            }
        }

        assert_eq!(pieces, [b"one".to_vec(), b"\xff\x00".to_vec()]);
    }

    #[test]
    fn a_proxy_is_for_what_is_not_on_this_computer_and_not_excepted() {
        let set = Matcher::builder()
            .all("http://me:p%40ss@proxy.test:3128")
            .build();
        // The first two are what every Mac starts with.
        let except = ["*.local", "169.254/16", "10.0.0.0/8", "intranet"].map(String::from);
        let through =
            |url: &str| proxy(&url.parse().unwrap(), &set, &except).map(|proxy| proxy.to_string());

        for url in ["https://example.com", "http://11.0.0.1", "http://mylocal"] {
            assert_eq!(
                through(url).as_deref(),
                Some("http://me:p%40ss@proxy.test:3128/"),
                "{url}"
            );
        }

        for url in [
            "http://localhost:3000",
            "http://app.localhost",
            "http://127.0.0.1:8080",
            "http://[::1]:8080",
            "http://printer.local",
            "http://169.254.1.2",
            "https://10.1.2.3",
            "http://intranet",
        ] {
            assert_eq!(through(url), None, "{url}");
        }
    }

    /// Asks for `path` and gives the answer's status, what it said, and why it failed.
    fn ask(base: &str, path: &str, more: Json) -> (u64, String, String) {
        let mut request =
            json!({ "method": "GET", "requestId": 1, "url": format!("{base}{path}") });

        request
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());

        let mut events = run(request, PathBuf::new());
        let (mut status, mut said) = (0, String::new());

        loop {
            let event = events.blocking_recv().unwrap();

            match event[0].as_str().unwrap() {
                "didReceiveNetworkResponse" => status = event[1][1].as_u64().unwrap(),
                "didReceiveNetworkData" => said = event[1][1].as_str().unwrap().to_owned(),
                "didCompleteNetworkResponse" => {
                    return (status, said, event[1][1].as_str().unwrap().to_owned());
                }
                _ => {}
            }
        }
    }

    #[test]
    fn cookies_are_kept_and_a_redirect_is_followed_unless_the_request_says_otherwise() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());

        // `/set` sets a cookie, `/hop` sets another and redirects, and `/said` says which
        // cookies came with the request.
        thread::spawn(move || {
            for stream in server.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 4096];
                let read = stream.read(&mut asked).unwrap();
                let asked = String::from_utf8_lossy(&asked[..read]).to_lowercase();
                let cookies = asked
                    .lines()
                    .find_map(|line| line.strip_prefix("cookie: "))
                    .unwrap_or("none");
                let answer = if asked.starts_with("get /set ") {
                    "200 OK\r\nset-cookie: a=1; Max-Age=600\r\ncontent-length: 0\r\n\r\n".to_owned()
                } else if asked.starts_with("get /hop ") {
                    "302 Found\r\nlocation: /said\r\nset-cookie: b=2\r\ncontent-length: 0\r\n\r\n"
                        .to_owned()
                } else {
                    format!(
                        "200 OK\r\ncontent-length: {}\r\n\r\n{cookies}",
                        cookies.len()
                    )
                };

                // It says it closes, so the client does not send the next request down it.
                let answer = answer.replacen("\r\n", "\r\nconnection: close\r\n", 1);

                stream
                    .write_all(format!("HTTP/1.1 {answer}").as_bytes())
                    .unwrap();
            }
        });

        // None yet, then the one that was set, unless the request leaves cookies out.
        assert_eq!(ask(&base, "/said", json!({})).1, "none");
        assert_eq!(ask(&base, "/set", json!({})).0, 200);
        assert_eq!(ask(&base, "/said", json!({})).1, "a=1");
        assert_eq!(
            ask(&base, "/said", json!({ "withCredentials": false })).1,
            "none"
        );

        // A redirect as its own answer, and one refused. Neither request keeps its cookie.
        let leave = json!({ "withCredentials": false });
        let (status, _, error) = ask(
            &base,
            "/hop",
            json!({ "redirect": "manual", "withCredentials": false }),
        );

        assert_eq!((status, error.as_str()), (302, ""));

        let (status, _, error) = ask(
            &base,
            "/hop",
            json!({ "redirect": "error", "withCredentials": false }),
        );

        assert_eq!(status, 0);
        assert!(error.contains("redirected"), "{error}");
        assert_eq!(ask(&base, "/hop", leave).1, "none");
        assert_eq!(ask(&base, "/said", json!({})).1, "a=1");

        // One followed, with the cookie it set on the way.
        let (status, said, _) = ask(&base, "/hop", json!({}));
        let mut said: Vec<_> = said.split("; ").collect();

        said.sort_unstable();
        assert_eq!((status, said), (200, vec!["a=1", "b=2"]));
    }
}
