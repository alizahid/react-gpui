//! The Rust half of `@react-gpui/storage`: an app's values, in one JSON file in its data folder.
//!
//! ponytail: every change writes the whole file, which suits settings and not megabytes. Keep
//! the methods and put SQLite behind them when an app stores more than that.

use std::{fs, path::PathBuf};

use react_gpui::{Context, Json, Module};
use serde_json::Map;

struct Storage {
    path: PathBuf,
    values: Map<String, Json>,
}

impl Storage {
    /// What the file holds. No file is an empty store. One that cannot be read as a store is
    /// moved aside before the next change writes over it, for whoever wants what was in it.
    fn open(path: PathBuf) -> Self {
        let values = match fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|error| {
                let aside = path.with_extension("json.unreadable");

                eprintln!(
                    "storage: {} is not a store ({error}); it is now {}",
                    path.display(),
                    aside.display()
                );
                fs::rename(&path, aside).ok();

                Map::new()
            }),
            Err(_) => Map::new(),
        };

        Self { path, values }
    }

    /// Writes the values beside the file and puts that in its place, so that a crash leaves
    /// the file as it was or as it should be, and never part of one.
    fn save(&self) -> Result<(), String> {
        let write = || {
            if let Some(folder) = self.path.parent() {
                fs::create_dir_all(folder)?;
            }

            let beside = self.path.with_extension("json.new");

            fs::write(&beside, serde_json::to_string(&self.values)?)?;
            fs::rename(beside, &self.path)
        };

        write().map_err(|error: std::io::Error| {
            format!("storage: could not write {}: {error}", self.path.display())
        })
    }
}

impl Module for Storage {
    fn name(&self) -> &'static str {
        "storage"
    }

    fn call(&mut self, method: &str, payload: Json) -> Result<Json, String> {
        let key = || {
            payload["key"]
                .as_str()
                .ok_or(format!("storage: {method} needs a key"))
        };

        match method {
            // Everything, once: the JavaScript half reads from its own copy after that.
            "all" => return Ok(Json::Object(self.values.clone())),
            "set" => {
                self.values
                    .insert(key()?.to_owned(), payload["value"].clone());
            }
            "delete" => {
                if self.values.remove(key()?).is_none() {
                    return Ok(Json::Null);
                }
            }
            "clear" => self.values.clear(),
            _ => return Err(format!("storage has no {method}")),
        }

        self.save().map(|()| Json::Null)
    }
}

/// The store of the app the host is for: `storage.json` in its data folder.
pub fn module(context: &Context) -> Box<dyn Module> {
    Box::new(Storage::open(context.data.join("storage.json")))
}

#[cfg(test)]
mod tests {
    use react_gpui::json;

    use super::*;

    #[test]
    fn values_are_there_when_the_file_is_opened_again() {
        let folder =
            std::env::temp_dir().join(format!("react-gpui-storage-{}", std::process::id()));
        let path = folder.join("deep/storage.json");
        let mut storage = Storage::open(path.clone());

        // The folder is made by the first change, and each change is on disk when it returns.
        assert_eq!(storage.call("all", Json::Null), Ok(json!({})));
        storage
            .call("set", json!({ "key": "theme", "value": "dark" }))
            .unwrap();
        storage
            .call("set", json!({ "key": "size", "value": { "width": 900 } }))
            .unwrap();
        storage.call("delete", json!({ "key": "theme" })).unwrap();
        storage
            .call("delete", json!({ "key": "never set" }))
            .unwrap();
        assert!(storage.call("set", Json::Null).is_err());
        assert!(!path.with_extension("json.new").exists());

        let mut storage = Storage::open(path.clone());

        assert_eq!(
            storage.call("all", Json::Null),
            Ok(json!({ "size": { "width": 900 } }))
        );
        storage.call("clear", Json::Null).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{}");

        // What is not a store is kept, out of the way of the one that replaces it.
        fs::write(&path, "{ not json").unwrap();

        let mut storage = Storage::open(path.clone());

        assert_eq!(storage.call("all", Json::Null), Ok(json!({})));
        assert_eq!(
            fs::read_to_string(path.with_extension("json.unreadable")).unwrap(),
            "{ not json"
        );
        fs::remove_dir_all(folder).unwrap();
    }
}
