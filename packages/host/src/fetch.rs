//! The host half of `fetch`. Requests run on a Tokio runtime of their own, through one client
//! that keeps its connections open and speaks HTTP/2 where the server does.

use std::{
    collections::HashMap,
    error::Error,
    future::Future,
    path::Path,
    pin::Pin,
    sync::{LazyLock, Mutex},
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use gpui::http_client::{AsyncBody, HttpClient, Request, Response, Url, http::HeaderValue};
use reqwest::{
    Method,
    header::CONTENT_LENGTH,
    multipart::{Form, Part},
};
use serde_json::{Value as Json, json};
use tokio::{runtime::Runtime, task::AbortHandle};

static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("fetch")
        .enable_all()
        .build()
        .expect("the runtime that requests are made on could not start")
});

/// It names itself, as a browser does and as some servers insist on. A request's own
/// `user-agent` header takes this one's place.
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent(concat!("react-gpui/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("the client that requests are made with could not start")
});

/// The requests under way, by the id JavaScript has for each, so that one can be stopped.
static RUNNING: LazyLock<Mutex<HashMap<u64, AbortHandle>>> = LazyLock::new(Mutex::default);

/// Makes a request and gives what `xhr.ts` expects, or nothing if it was stopped first.
/// A relative path to a file starts at `root`.
pub async fn run(request: Json, root: std::path::PathBuf) -> Option<Json> {
    let id = request["id"].clone();
    let key = id.as_u64().unwrap_or(0);
    let task = RUNTIME.spawn(async move { send(&request, &root).await });

    RUNNING.lock().unwrap().insert(key, task.abort_handle());

    let answer = task.await;

    RUNNING.lock().unwrap().remove(&key);

    match answer {
        Ok(Ok(mut response)) => {
            response["id"] = id;
            Some(response)
        }
        Ok(Err(error)) => Some(json!({ "id": id, "error": error })),
        // Stopped, so nobody is waiting for it.
        Err(_) => None,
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

/// What JavaScript sent as `{ text }` or `{ base64 }`.
fn bytes(value: &Json) -> Result<Vec<u8>, String> {
    match value["base64"].as_str() {
        Some(data) => STANDARD.decode(data).map_err(|error| error.to_string()),
        None => Ok(value["text"].as_str().unwrap_or_default().into()),
    }
}

/// One part of a form: a file sent from disk, or text or bytes from JavaScript.
async fn part(value: &Json, root: &Path) -> Result<Part, String> {
    let mut part = match value["file"].as_str() {
        Some(path) => Part::file(root.join(path))
            .await
            .map_err(|error| format!("{path}: {error}"))?,
        None => Part::bytes(bytes(value)?),
    };

    if let Some(name) = value["name"].as_str() {
        part = part.file_name(name.to_owned());
    }

    if let Some(kind) = value["type"].as_str().filter(|kind| !kind.is_empty()) {
        part = part.mime_str(kind).map_err(describe)?;
    }

    Ok(part)
}

async fn send(request: &Json, root: &Path) -> Result<Json, String> {
    let method = request["method"].as_str().unwrap_or("GET");
    let mut builder = CLIENT.request(
        Method::from_bytes(method.as_bytes()).map_err(describe)?,
        request["url"].as_str().unwrap_or_default(),
    );

    for header in request["headers"].as_array().into_iter().flatten() {
        if let (Some(name), Some(value)) = (header[0].as_str(), header[1].as_str()) {
            builder = builder.header(name, value);
        }
    }

    let body = &request["body"];

    if let Some(entries) = body["form"].as_array() {
        let mut form = Form::new();

        for entry in entries {
            let name = entry[0].as_str().unwrap_or_default().to_owned();

            form = form.part(name, part(&entry[1], root).await?);
        }

        builder = builder.multipart(form);
    } else if let Some(path) = body["file"].as_str() {
        // Read as it is sent, never whole. Its length is said, since not every server takes a
        // body that comes in pieces of no known total.
        let open = async {
            let file = tokio::fs::File::open(root.join(path)).await?;
            let length = file.metadata().await?.len();

            std::io::Result::Ok((file, length))
        };
        let (file, length) = open.await.map_err(|error| format!("{path}: {error}"))?;

        builder = builder.header(CONTENT_LENGTH, length).body(file);
    } else if !body.is_null() {
        builder = builder.body(bytes(body)?);
    }

    // A 404 is a response, not a failure, as in browsers.
    let response = builder.send().await.map_err(describe)?;
    let status = response.status();
    let url = response.url().to_string();
    let headers: Vec<_> = response
        .headers()
        .iter()
        .filter_map(|(name, value)| Some(json!([name.as_str(), value.to_str().ok()?])))
        .collect();
    let body = response.bytes().await.map_err(describe)?;

    Ok(json!({
        "url": url,
        "status": status.as_u16(),
        "statusText": status.canonical_reason().unwrap_or_default(),
        "headers": headers,
        "body": crate::host::content(body.into()),
    }))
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
            let mut response = CLIENT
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
