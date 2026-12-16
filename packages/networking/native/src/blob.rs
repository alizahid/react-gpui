//! Bytes that JavaScript holds by name: what a `Blob` is there, as React Native has it. The
//! bytes of an answer stay here until they are read, and a file is only its path until it is
//! sent, so neither has to cross to JavaScript to be passed along.
// ponytail: a reload leaves the old app's blobs here, which only a long session of developing
// would notice. Clear them with the engine if it does.

use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    borrow::Cow,
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

use serde_json::Value as Json;

#[derive(Clone)]
enum Source {
    Bytes(Arc<Vec<u8>>),
    File(PathBuf),
}

static BLOBS: LazyLock<Mutex<HashMap<String, Source>>> = LazyLock::new(Mutex::default);

/// A blob as JavaScript names one: some of what is kept under an id, since a slice of a blob
/// is the same bytes by another offset and size.
pub struct Slice {
    source: Source,
    offset: usize,
    size: usize,
}

/// Looks up `{ blobId, offset, size }`.
pub fn find(data: &Json) -> Result<Slice, String> {
    let id = data["blobId"].as_str().unwrap_or_default();
    let source = BLOBS.lock().unwrap().get(id).cloned();

    Ok(Slice {
        source: source.ok_or_else(|| format!("no blob is kept as {id:?}"))?,
        offset: data["offset"].as_u64().unwrap_or(0) as usize,
        size: data["size"].as_u64().unwrap_or(0) as usize,
    })
}

impl Slice {
    /// The file this is all of, which can then be sent from disk without being read here.
    pub fn file(&self) -> Option<&Path> {
        match &self.source {
            Source::File(path) if self.offset == 0 => std::fs::metadata(path)
                .is_ok_and(|found| found.len() <= self.size as u64)
                .then_some(path),
            _ => None,
        }
    }

    pub fn read(&self) -> Result<Vec<u8>, String> {
        let bytes = match &self.source {
            Source::Bytes(bytes) => Cow::Borrowed(&bytes[..]),
            Source::File(path) => Cow::Owned(
                std::fs::read(path).map_err(|error| format!("{}: {error}", path.display()))?,
            ),
        };
        let start = self.offset.min(bytes.len());
        let end = start.saturating_add(self.size).min(bytes.len());

        Ok(bytes[start..end].to_vec())
    }
}

/// Keeps what JavaScript made a `Blob` of: text, and other blobs.
pub fn create(id: &str, parts: &Json) -> Result<(), String> {
    let mut bytes = Vec::new();

    for part in parts.as_array().into_iter().flatten() {
        match part["type"].as_str() {
            Some("blob") => bytes.extend(find(&part["data"])?.read()?),
            Some("base64") => bytes.extend(
                STANDARD
                    .decode(part["data"].as_str().unwrap_or_default())
                    .map_err(|error| error.to_string())?,
            ),
            _ => bytes.extend_from_slice(part["data"].as_str().unwrap_or_default().as_bytes()),
        }
    }

    BLOBS
        .lock()
        .unwrap()
        .insert(id.to_owned(), Source::Bytes(Arc::new(bytes)));

    Ok(())
}

/// Puts a file behind a name. Nothing of it is read until it is asked for.
pub fn file(id: &str, path: PathBuf) {
    BLOBS
        .lock()
        .unwrap()
        .insert(id.to_owned(), Source::File(path));
}

/// Keeps bytes that came from elsewhere, an answer's for one, and gives the name they have.
pub fn keep(bytes: Vec<u8>) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);

    let id = format!("host-{}", NEXT.fetch_add(1, Ordering::Relaxed));

    BLOBS
        .lock()
        .unwrap()
        .insert(id.clone(), Source::Bytes(Arc::new(bytes)));

    id
}

pub fn release(id: &str) {
    BLOBS.lock().unwrap().remove(id);
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_blob_is_its_parts_and_a_slice_is_some_of_it() {
        create("a", &json!([{ "type": "string", "data": "héllo " }])).unwrap();

        // Bytes, which JavaScript sends as base64.
        create("bytes", &json!([{ "type": "base64", "data": "AP8=" }])).unwrap();
        assert_eq!(
            find(&json!({ "blobId": "bytes", "offset": 0, "size": 2 }))
                .unwrap()
                .read()
                .unwrap(),
            [0, 255]
        );

        let slice = json!({ "blobId": "a", "offset": 1, "size": 2 });
        let parts = json!([
            { "type": "blob", "data": slice },
            { "type": "string", "data": "wörld" },
        ]);

        create("b", &parts).unwrap();

        let whole = json!({ "blobId": "b", "offset": 0, "size": 99 });

        assert_eq!(find(&whole).unwrap().read().unwrap(), "éwörld".as_bytes());
        assert!(find(&whole).unwrap().file().is_none());

        release("b");
        assert!(find(&whole).is_err());
    }

    #[test]
    fn a_file_is_sent_from_disk_only_when_all_of_it_is_asked_for() {
        let path = std::env::temp_dir().join("react-gpui-blob-test.txt");

        std::fs::write(&path, "0123456789").unwrap();
        file("f", path.clone());

        let whole = find(&json!({ "blobId": "f", "offset": 0, "size": 10 })).unwrap();
        let some = find(&json!({ "blobId": "f", "offset": 2, "size": 3 })).unwrap();

        assert_eq!(whole.file(), Some(path.as_path()));
        assert!(some.file().is_none());
        assert_eq!(some.read().unwrap(), b"234");

        std::fs::remove_file(&path).unwrap();
        assert!(whole.file().is_none());
        assert!(whole.read().is_err());
    }
}
