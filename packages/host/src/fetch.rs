//! The host half of `fetch`. Runs on a background thread and returns what `fetch.ts` expects.

use std::io::Read;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value as Json, json};

pub fn run(request: &Json) -> Json {
    let id = &request["id"];

    match send(request) {
        Ok(mut response) => {
            response["id"] = id.clone();
            response
        }
        Err(error) => json!({ "id": id, "error": error }),
    }
}

fn send(request: &Json) -> Result<Json, String> {
    let url = request["url"].as_str().unwrap_or_default();
    let mut builder = ureq::http::Request::builder()
        .method(request["method"].as_str().unwrap_or("GET"))
        .uri(url);

    for header in request["headers"].as_array().into_iter().flatten() {
        if let (Some(name), Some(value)) = (header[0].as_str(), header[1].as_str()) {
            builder = builder.header(name, value);
        }
    }

    let body = match request["body"].as_str() {
        Some(body) => STANDARD.decode(body).map_err(|error| error.to_string())?,
        None => Vec::new(),
    };

    // A 404 is a response, not a failure, as in browsers.
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into();
    let response = agent
        .run(builder.body(body).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;

    let status = response.status();
    let headers: Vec<_> = response
        .headers()
        .iter()
        .filter_map(|(name, value)| Some(json!([name.as_str(), value.to_str().ok()?])))
        .collect();
    let mut bytes = Vec::new();

    response
        .into_body()
        .into_reader()
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;

    Ok(json!({
        "url": url,
        "status": status.as_u16(),
        "statusText": status.canonical_reason().unwrap_or_default(),
        "headers": headers,
        "body": STANDARD.encode(bytes),
    }))
}
