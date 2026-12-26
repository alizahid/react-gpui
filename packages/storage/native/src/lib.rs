//! The Rust half of `@react-gpui/storage`: an app's values, in one encrypted file in its data
//! folder. The file is a nonce, then the values as JSON under AES-256-GCM. The key is in the
//! system's keyring: Keychain, Credential Manager or Secret Service. An app that is being
//! developed has a file of its own, and none of its keys there: see `module`.
//!
//! ponytail: every change writes the whole file, which suits settings and not megabytes. Keep
//! the methods and put SQLite behind them when an app stores more than that.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use aws_lc_rs::aead::{AES_256_GCM, Aad, NONCE_LEN, Nonce, RandomizedNonceKey};
use react_gpui::{Context, Json, Module};
use serde_json::Map;

struct Store {
    path: PathBuf,
    key: RandomizedNonceKey,
    values: Map<String, Json>,
}

impl Store {
    /// What the file holds. No file is an empty store. One that the key does not open is moved
    /// aside before the next change writes over it, for whoever wants what was in it.
    fn open(folder: &Path, key: &[u8]) -> Result<Self, String> {
        let mut store = Self {
            path: folder.join("storage.bin"),
            key: RandomizedNonceKey::new(&AES_256_GCM, key)
                .map_err(|_| "storage: the key in the system's keyring is not one".to_owned())?,
            values: Map::new(),
        };

        match fs::read(&store.path) {
            Ok(file) => match store.decrypt(file) {
                Some(values) => store.values = values,
                None => {
                    let aside = store.path.with_extension("bin.unreadable");

                    eprintln!(
                        "storage: {} cannot be decrypted; it is now {}",
                        store.path.display(),
                        aside.display()
                    );
                    fs::rename(&store.path, aside).ok();
                }
            },
            // Before the file was encrypted it was `storage.json`: take that over.
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let plain = folder.join("storage.json");

                if let Ok(text) = fs::read_to_string(&plain)
                    && let Ok(values) = serde_json::from_str(&text)
                {
                    store.values = values;
                    store.save()?;
                    fs::remove_file(&plain).map_err(|error| {
                        format!("storage: could not remove {}: {error}", plain.display())
                    })?;
                }
            }
            // It is there and cannot be read, so it must not be written over.
            Err(error) => {
                return Err(format!(
                    "storage: could not read {}: {error}",
                    store.path.display()
                ));
            }
        }

        Ok(store)
    }

    fn decrypt(&self, mut file: Vec<u8>) -> Option<Map<String, Json>> {
        let (nonce, sealed) = file.split_at_mut_checked(NONCE_LEN)?;
        let nonce = Nonce::try_assume_unique_for_key(nonce).ok()?;
        let text = self.key.open_in_place(nonce, Aad::empty(), sealed).ok()?;

        serde_json::from_slice(text).ok()
    }

    /// Writes the values beside the file and puts that in its place, so that a crash leaves
    /// the file as it was or as it should be, and never part of one.
    fn save(&self) -> Result<(), String> {
        let write = || {
            if let Some(folder) = self.path.parent() {
                fs::create_dir_all(folder)?;
            }

            let mut sealed = serde_json::to_vec(&self.values)?;
            let nonce = self
                .key
                .seal_in_place_append_tag(Aad::empty(), &mut sealed)
                .map_err(|_| io::Error::other("encryption failed"))?;
            let beside = self.path.with_extension("bin.new");

            fs::write(&beside, [nonce.as_ref().as_slice(), &sealed].concat())?;
            fs::rename(beside, &self.path)
        };

        write().map_err(|error: io::Error| {
            format!("storage: could not write {}: {error}", self.path.display())
        })
    }
}

/// The app's key, from the system's keyring, where the first run puts a random one. Only a
/// keyring that says it has none gets a new key: one that is locked or refuses is an error.
fn keyring(app: &str) -> Result<Vec<u8>, String> {
    let failed = |error| format!("storage: no key from the system's keyring: {error}");
    let entry = keyring::Entry::new(app, "storage").map_err(failed)?;

    match entry.get_secret() {
        Err(keyring::Error::NoEntry) => {
            let mut key = vec![0; 32];

            aws_lc_rs::rand::fill(&mut key)
                .map_err(|_| "storage: could not make a key".to_owned())?;
            entry.set_secret(&key).map_err(failed)?;

            Ok(key)
        }
        found => found.map_err(failed),
    }
}

struct Storage<K> {
    folder: PathBuf,
    key: K,
    /// Opened at the first call, so an app that stores nothing does not ask for the key. A
    /// failure is kept too: someone who says no to the keyring is asked once, not every call.
    store: Option<Result<Store, String>>,
}

impl<K: Fn() -> Result<Vec<u8>, String>> Storage<K> {
    fn new(folder: PathBuf, key: K) -> Self {
        Self {
            folder,
            key,
            store: None,
        }
    }
}

impl<K: Fn() -> Result<Vec<u8>, String> + 'static> Module for Storage<K> {
    fn name(&self) -> &'static str {
        "storage"
    }

    fn call(&mut self, method: &str, payload: Json) -> Result<Json, String> {
        let store = self
            .store
            .get_or_insert_with(|| (self.key)().and_then(|key| Store::open(&self.folder, &key)))
            .as_mut()
            .map_err(|error| error.clone())?;
        let key = || {
            payload["key"]
                .as_str()
                .ok_or(format!("storage: {method} needs a key"))
        };

        match method {
            // Everything, once: the JavaScript half reads from its own copy after that.
            "all" => return Ok(Json::Object(store.values.clone())),
            "set" => {
                store
                    .values
                    .insert(key()?.to_owned(), payload["value"].clone());
            }
            "delete" => {
                if store.values.remove(key()?).is_none() {
                    return Ok(Json::Null);
                }
            }
            "clear" => store.values.clear(),
            _ => return Err(format!("storage has no {method}")),
        }

        store.save().map(|()| Json::Null)
    }
}

/// The store of the app the host is for: `storage.bin` in its data folder.
///
/// As the app is developed it is in a folder of its own, under a key that anyone can know. The
/// Keychain goes by a program's signature, so it would ask again after every build of the host.
/// It would ask for the app that is installed as well, had the one in development made the key.
pub fn module(context: &Context) -> Box<dyn Module> {
    if context.dev {
        return Box::new(Storage::new(context.data.join("development"), || {
            Ok(vec![0; 32])
        }));
    }

    let app = context.name.clone();

    Box::new(Storage::new(context.data.clone(), move || keyring(&app)))
}

#[cfg(test)]
mod tests {
    use react_gpui::json;

    use super::*;

    fn open(folder: &Path, key: u8) -> Storage<impl Fn() -> Result<Vec<u8>, String> + use<>> {
        Storage::new(folder.to_owned(), move || Ok(vec![key; 32]))
    }

    #[test]
    fn values_are_there_when_the_file_is_opened_again() {
        let root = std::env::temp_dir().join(format!("react-gpui-storage-{}", std::process::id()));
        let folder = root.join("deep");
        let path = folder.join("storage.bin");
        let mut storage = open(&folder, 1);

        // The folder is made by the first change, and each change is on disk when it returns.
        assert_eq!(storage.call("all", Json::Null), Ok(json!({})));
        storage
            .call("set", json!({ "key": "theme", "value": "dark" }))
            .unwrap();
        storage
            .call("set", json!({ "key": "token", "value": "hunter2" }))
            .unwrap();
        storage.call("delete", json!({ "key": "theme" })).unwrap();
        storage
            .call("delete", json!({ "key": "never set" }))
            .unwrap();
        assert!(storage.call("set", Json::Null).is_err());
        assert!(!path.with_extension("bin.new").exists());

        // Neither a key nor a value is there to be read, and no two writes look alike.
        let sealed = fs::read(&path).unwrap();

        for text in ["token", "hunter2"] {
            assert!(!sealed.windows(text.len()).any(|at| at == text.as_bytes()));
        }

        storage
            .call("set", json!({ "key": "token", "value": "hunter2" }))
            .unwrap();
        assert_ne!(fs::read(&path).unwrap(), sealed);
        assert_eq!(
            open(&folder, 1).call("all", Json::Null),
            Ok(json!({ "token": "hunter2" }))
        );

        // No key, no store: nothing is read or written over.
        let sealed = fs::read(&path).unwrap();
        let mut locked = Storage::new(folder.clone(), || Err("locked".to_owned()));

        assert_eq!(locked.call("clear", Json::Null), Err("locked".to_owned()));
        assert_eq!(fs::read(&path).unwrap(), sealed);

        // What the key does not open is kept, out of the way of the one that replaces it.
        assert_eq!(open(&folder, 2).call("all", Json::Null), Ok(json!({})));
        assert_eq!(
            fs::read(path.with_extension("bin.unreadable")).unwrap(),
            sealed
        );

        // A plain `storage.json` from before is taken over, and does not stay.
        fs::write(folder.join("storage.json"), r#"{"size":900}"#).unwrap();
        assert_eq!(
            open(&folder, 1).call("all", Json::Null),
            Ok(json!({ "size": 900 }))
        );
        assert!(!folder.join("storage.json").exists());
        assert_eq!(
            open(&folder, 1).call("all", Json::Null),
            Ok(json!({ "size": 900 }))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_app_in_development_has_a_store_of_its_own_and_asks_no_keyring() {
        let data = std::env::temp_dir().join(format!("react-gpui-develop-{}", std::process::id()));
        let context = Context {
            name: "react-gpui-storage-develop".to_owned(),
            data: data.clone(),
            root: PathBuf::new(),
            dev: true,
        };

        module(&context)
            .call("set", json!({ "key": "theme", "value": "dark" }))
            .unwrap();
        assert!(!data.join("storage.bin").exists());
        // It opens with the key that is written here, so no other was made.
        assert_eq!(
            open(&data.join("development"), 0).call("all", Json::Null),
            Ok(json!({ "theme": "dark" }))
        );
        fs::remove_dir_all(data).unwrap();
    }

    /// `cargo test -- --ignored` asks the real keyring, and leaves nothing in it.
    #[test]
    #[ignore = "writes to the system's keyring"]
    fn the_keyring_keeps_the_key_it_was_given() {
        let app = format!("react-gpui-storage-test-{}", std::process::id());
        let key = keyring(&app).unwrap();

        assert_eq!(key.len(), 32);
        assert_eq!(keyring(&app), Ok(key));
        keyring::Entry::new(&app, "storage")
            .unwrap()
            .delete_credential()
            .unwrap();
    }
}
