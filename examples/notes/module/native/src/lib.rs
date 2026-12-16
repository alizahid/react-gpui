//! Reading and writing a note's file, off the main thread.

use std::{fs, path::Path, path::PathBuf};

use react_gpui::{
    Context, Json, Module, Reply,
    gpui::{App, AppContext},
    json,
};

struct Notes {
    data: PathBuf,
}

fn file(method: &str, payload: &Json) -> Result<Json, String> {
    let path = payload["path"]
        .as_str()
        .ok_or(format!("notes: {method} needs a path"))?;
    let failed = |error: std::io::Error| format!("notes: could not {method} {path}: {error}");

    match method {
        "read" => fs::read_to_string(path).map(Json::from).map_err(failed),
        "write" => {
            let text = payload["text"].as_str().ok_or("notes: write needs text")?;

            if let Some(folder) = Path::new(path).parent() {
                fs::create_dir_all(folder).map_err(failed)?;
            }

            // ponytail: not atomic; a draft is in storage too. Write beside and rename if it matters.
            fs::write(path, text).map_err(failed)?;

            Ok(Json::Null)
        }
        _ => Err(format!("notes has no {method}")),
    }
}

impl Module for Notes {
    fn name(&self) -> &'static str {
        "notes"
    }

    fn call(&mut self, method: &str, _payload: Json) -> Result<Json, String> {
        match method {
            "dir" => Ok(json!(self.data)),
            _ => Err(format!("notes has no {method}")),
        }
    }

    fn call_async(&mut self, method: &str, payload: Json, reply: Reply, cx: &mut App) {
        let method = method.to_owned();
        let events = reply.events();
        let path = payload["path"].clone();
        let written = method == "write";
        let task = cx.background_spawn(async move { file(&method, &payload) });

        cx.spawn(async move |cx| {
            let answer = task.await;

            cx.update(|cx| {
                if written && answer.is_ok() {
                    events.emit(cx, "saved", json!({ "path": path }));
                }

                reply.send(cx, answer);
            });
        })
        .detach();
    }
}

pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(Notes {
        data: context.data.clone(),
    })
}
