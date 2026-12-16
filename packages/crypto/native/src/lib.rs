//! The Rust half of `@react-gpui/crypto`: the cryptography itself, done by AWS-LC, which
//! `@react-gpui/networking` already has for TLS. JavaScript keeps the keys and says what to
//! do with them, one operation at a time, so nothing is kept here. Bytes cross as base64. A
//! private key comes as PKCS #8 and a public one as a `SubjectPublicKeyInfo`, which are the
//! forms the web's own `exportKey` gives.

use std::num::NonZeroU32;

use aws_lc_rs::{
    aead, agreement,
    cipher::{
        self, DecryptingKey, DecryptionContext, EncryptingKey, EncryptionContext,
        PaddedBlockDecryptingKey, PaddedBlockEncryptingKey, UnboundCipherKey,
    },
    digest,
    encoding::{AsBigEndian, AsDer, Curve25519SeedBin, Pkcs8V1Der, PublicKeyX509Der},
    hkdf, hmac,
    key_wrap::{self, AesKek, KeyWrap},
    pbkdf2,
    rand::SystemRandom,
    rsa::{
        self, KeySize, OaepPrivateDecryptingKey, OaepPublicEncryptingKey, PrivateDecryptingKey,
        PublicEncryptingKey,
    },
    signature::{self, EcdsaKeyPair, Ed25519KeyPair, KeyPair as _, RsaPssSaltLength},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use react_gpui::{Context, Json, Module, Reply, gpui::App, json};

/// What every PKCS #8 of an X25519 key starts with, before the 32 bytes that are the key.
/// AWS-LC reads and writes that key only bare.
const X25519_PKCS8: [u8; 16] = [
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20,
];

struct Crypto;

impl Module for Crypto {
    fn name(&self) -> &'static str {
        "crypto"
    }

    /// One operation, done off the thread that draws.
    fn call_async(&mut self, _method: &str, payload: Json, reply: Reply, cx: &mut App) {
        let done = cx.background_executor().spawn(async move { run(&payload) });

        cx.spawn(async move |cx| {
            let answer = done.await;

            cx.update(|cx| reply.send(cx, answer));
        })
        .detach();
    }
}

/// `crypto.subtle`'s other half. It keeps nothing, so every app's is the same.
pub fn module(_context: &Context) -> Box<dyn Module> {
    Box::new(Crypto)
}

/// Does `{ op, ... }` and gives its answer: bytes as base64, several of them by name, or
/// whether a signature was good. What it refuses is said in words.
pub fn run(request: &Json) -> Result<Json, String> {
    let text = |name: &str| request[name].as_str().unwrap_or_default();
    let bytes = |name: &str| {
        STANDARD
            .decode(text(name))
            .map_err(|error| format!("{name}: {error}"))
    };
    let number = |name: &str| request[name].as_u64().unwrap_or(0) as usize;
    let undo = request["decrypt"] == true;

    Ok(match text("op") {
        "digest" => give(digest::digest(hash(text("hash"))?, &bytes("data")?).as_ref()),
        "hmac" => {
            let algorithm = match text("hash") {
                "SHA-1" => hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY,
                "SHA-256" => hmac::HMAC_SHA256,
                "SHA-384" => hmac::HMAC_SHA384,
                "SHA-512" => hmac::HMAC_SHA512,
                other => return Err(unknown("hash", other)),
            };
            let key = hmac::Key::new(algorithm, &bytes("key")?);
            let data = bytes("data")?;

            match request["signature"].is_string() {
                true => json!(hmac::verify(&key, &data, &bytes("signature")?).is_ok()),
                false => give(hmac::sign(&key, &data).as_ref()),
            }
        }
        "aes" => give(&aes(
            text("mode"),
            undo,
            &bytes("key")?,
            &bytes("iv")?,
            bytes("data")?,
            &bytes("aad")?,
            request,
        )?),
        "pbkdf2" => {
            let algorithm = match text("hash") {
                "SHA-1" => pbkdf2::PBKDF2_HMAC_SHA1,
                "SHA-256" => pbkdf2::PBKDF2_HMAC_SHA256,
                "SHA-384" => pbkdf2::PBKDF2_HMAC_SHA384,
                "SHA-512" => pbkdf2::PBKDF2_HMAC_SHA512,
                other => return Err(unknown("hash", other)),
            };
            let iterations = NonZeroU32::new(number("iterations") as u32)
                .ok_or("iterations: there must be at least one")?;
            let mut out = vec![0; number("length")];

            pbkdf2::derive(
                algorithm,
                iterations,
                &bytes("salt")?,
                &bytes("key")?,
                &mut out,
            );

            give(&out)
        }
        "hkdf" => {
            let algorithm = match text("hash") {
                "SHA-1" => hkdf::HKDF_SHA1_FOR_LEGACY_USE_ONLY,
                "SHA-256" => hkdf::HKDF_SHA256,
                "SHA-384" => hkdf::HKDF_SHA384,
                "SHA-512" => hkdf::HKDF_SHA512,
                other => return Err(unknown("hash", other)),
            };
            let info = bytes("info")?;
            let mut out = vec![0; number("length")];

            hkdf::Salt::new(algorithm, &bytes("salt")?)
                .extract(&bytes("key")?)
                .expand(&[&info], Length(out.len()))
                .and_then(|derived| derived.fill(&mut out))
                .map_err(|_| "length: more than this hash can derive")?;

            give(&out)
        }
        "generate" => generate(text("type"), request)?,
        "sign" => give(&sign(request, &bytes("key")?, &bytes("data")?)?),
        "verify" => json!(verify(
            request,
            &bytes("key")?,
            &bytes("data")?,
            &bytes("signature")?,
        )?),
        "derive" => {
            let key = bytes("key")?;
            let private = match text("namedCurve") {
                "X25519" => x25519(&key)?,
                curve => agreement::PrivateKey::from_private_key_der(agree(curve)?, &key)
                    .map_err(|error| format!("key: {error}"))?,
            };
            let public = agreement::UnparsedPublicKey::new(private.algorithm(), bytes("public")?);

            agreement::agree(&private, public, "the keys do not agree", |secret| {
                Ok(give(secret))
            })?
        }
        // The public half of a private key, which its JWK holds beside it.
        "public" => {
            const FAILED: &str = "the public key could not be worked out";

            let key = bytes("key")?;
            let public: PublicKeyX509Der = match text("type") {
                "Ed25519" => Ed25519KeyPair::from_pkcs8(&key)
                    .map_err(|error| format!("key: {error}"))?
                    .public_key()
                    .as_der(),
                "X25519" => x25519(&key)?
                    .compute_public_key()
                    .and_then(|public| public.as_der()),
                other => return Err(unknown("type", other)),
            }
            .map_err(|_| FAILED)?;

            give(public.as_ref())
        }
        "oaep" => {
            let algorithm = match text("hash") {
                "SHA-1" => &rsa::OAEP_SHA1_MGF1SHA1,
                "SHA-256" => &rsa::OAEP_SHA256_MGF1SHA256,
                "SHA-384" => &rsa::OAEP_SHA384_MGF1SHA384,
                "SHA-512" => &rsa::OAEP_SHA512_MGF1SHA512,
                other => return Err(unknown("hash", other)),
            };
            let (key, data, label) = (bytes("key")?, bytes("data")?, bytes("label")?);
            let label = (!label.is_empty()).then_some(&label[..]);

            if undo {
                let key = PrivateDecryptingKey::from_pkcs8(&key)
                    .and_then(|key| OaepPrivateDecryptingKey::new(key).map_err(Into::into))
                    .map_err(|error| format!("key: {error}"))?;
                let mut out = vec![0; key.min_output_size()];

                give(
                    key.decrypt(algorithm, &data, &mut out, label)
                        .map_err(|_| "the data could not be decrypted")?,
                )
            } else {
                let key = PublicEncryptingKey::from_der(&key)
                    .and_then(|key| OaepPublicEncryptingKey::new(key).map_err(Into::into))
                    .map_err(|error| format!("key: {error}"))?;
                let mut out = vec![0; key.ciphertext_size()];

                give(
                    key.encrypt(algorithm, &data, &mut out, label)
                        .map_err(|_| "the data is too long for this key")?,
                )
            }
        }
        other => return Err(unknown("op", other)),
    })
}

fn x25519(pkcs8: &[u8]) -> Result<agreement::PrivateKey, &'static str> {
    const WRONG: &str = "key: not an X25519 private key";

    let seed = pkcs8.strip_prefix(&X25519_PKCS8).ok_or(WRONG)?;

    agreement::PrivateKey::from_private_key(&agreement::X25519, seed).map_err(|_| WRONG)
}

fn give(bytes: &[u8]) -> Json {
    json!(STANDARD.encode(bytes))
}

fn unknown(what: &str, name: &str) -> String {
    format!("{what}: {name:?} is not supported")
}

fn hash(name: &str) -> Result<&'static digest::Algorithm, String> {
    Ok(match name {
        "SHA-1" => &digest::SHA1_FOR_LEGACY_USE_ONLY,
        "SHA-256" => &digest::SHA256,
        "SHA-384" => &digest::SHA384,
        "SHA-512" => &digest::SHA512,
        other => return Err(unknown("hash", other)),
    })
}

/// How many bytes HKDF is to derive, which it wants told by a type.
struct Length(usize);

impl hkdf::KeyType for Length {
    fn len(&self) -> usize {
        self.0
    }
}

fn aes(
    mode: &str,
    undo: bool,
    key: &[u8],
    iv: &[u8],
    mut data: Vec<u8>,
    aad: &[u8],
    request: &Json,
) -> Result<Vec<u8>, String> {
    const FAILED: &str = "the data could not be decrypted";

    const WRONG: &str = "key: not an AES key";

    let block = || {
        let algorithm = match key.len() {
            16 => &cipher::AES_128,
            24 => &cipher::AES_192,
            32 => &cipher::AES_256,
            _ => return Err(WRONG),
        };

        UnboundCipherKey::new(algorithm, key).map_err(|_| WRONG)
    };
    // A whole block, which is what CBC starts from and what CTR counts in.
    let first = || <[u8; 16]>::try_from(iv).map_err(|_| "iv: must be 16 bytes");

    match mode {
        "GCM" => {
            let algorithm = match key.len() {
                16 => &aead::AES_128_GCM,
                24 => &aead::AES_192_GCM,
                32 => &aead::AES_256_GCM,
                _ => return Err(WRONG.into()),
            };
            // ponytail: the iv and tag that every guide says to use, and nearly all code
            // does. Other lengths need AWS-LC's own interface, below this crate's.
            let nonce = aead::Nonce::try_assume_unique_for_key(iv)
                .map_err(|_| "iv: only one of 12 bytes is supported")?;

            if request["tagLength"]
                .as_u64()
                .is_some_and(|bits| bits != 128)
            {
                return Err("tagLength: only 128 is supported".into());
            }

            let key = aead::UnboundKey::new(algorithm, key)
                .map(aead::LessSafeKey::new)
                .map_err(|_| WRONG)?;
            let aad = aead::Aad::from(aad);

            if undo {
                let size = key
                    .open_in_place(nonce, aad, &mut data)
                    .map_err(|_| FAILED)?
                    .len();

                data.truncate(size);
            } else {
                key.seal_in_place_append_tag(nonce, aad, &mut data)
                    .map_err(|_| "the data could not be encrypted")?;
            }
        }
        "CBC" => {
            let first = first()?.into();

            if undo {
                let size = PaddedBlockDecryptingKey::cbc_pkcs7(block()?)
                    .and_then(|key| key.decrypt(&mut data, DecryptionContext::Iv128(first)))
                    .map_err(|_| FAILED)?
                    .len();

                data.truncate(size);
            } else {
                PaddedBlockEncryptingKey::cbc_pkcs7(block()?)
                    .and_then(|key| {
                        key.less_safe_encrypt(&mut data, EncryptionContext::Iv128(first))
                    })
                    .map_err(|_| "the data could not be encrypted")?;
            }
        }
        "CTR" => {
            // The web counts in the last `length` bits of the block and leaves the rest be.
            // AWS-LC counts in all of it, which is the same until those bits run out.
            // ponytail: a message that long is refused. Encrypt it in two parts if one is met.
            let bits = request["length"].as_u64().unwrap_or(0);
            let first = first()?;
            let start = u128::from_be_bytes(first);
            let room = match bits {
                1..=127 => (1u128 << bits) - (start & ((1u128 << bits) - 1)),
                128 => u128::MAX,
                _ => return Err("length: must be from 1 to 128".into()),
            };

            if data.len().div_ceil(16) as u128 > room {
                return Err("the counter would wrap, which is not supported".into());
            }

            // Counting forward undoes itself, so one direction does for both.
            match undo {
                true => DecryptingKey::ctr(block()?)
                    .and_then(|key| key.decrypt(&mut data, DecryptionContext::Iv128(first.into())))
                    .map(|_| ()),
                false => EncryptingKey::ctr(block()?)
                    .and_then(|key| {
                        key.less_safe_encrypt(&mut data, EncryptionContext::Iv128(first.into()))
                    })
                    .map(|_| ()),
            }
            .map_err(|_| "the data could not be encrypted")?;
        }
        "KW" => {
            let algorithm = match key.len() {
                16 => &key_wrap::AES_128,
                32 => &key_wrap::AES_256,
                _ => return Err("key: AES-KW takes a key of 128 or 256 bits".into()),
            };
            let key = AesKek::new(algorithm, key).map_err(|_| WRONG)?;
            let mut out = vec![0; data.len() + 8];
            let size = match undo {
                true => key.unwrap(&data, &mut out).map_err(|_| FAILED)?.len(),
                false => key
                    .wrap(&data, &mut out)
                    .map_err(|_| "the key could not be wrapped")?
                    .len(),
            };

            out.truncate(size);
            data = out;
        }
        other => return Err(unknown("mode", other)),
    }

    Ok(data)
}

fn curve(name: &str) -> Result<&'static signature::EcdsaSigningAlgorithm, String> {
    Ok(match name {
        "P-256" => &signature::ECDSA_P256_SHA256_FIXED_SIGNING,
        "P-384" => &signature::ECDSA_P384_SHA384_FIXED_SIGNING,
        "P-521" => &signature::ECDSA_P521_SHA512_FIXED_SIGNING,
        other => return Err(unknown("namedCurve", other)),
    })
}

fn agree(name: &str) -> Result<&'static agreement::Algorithm, String> {
    Ok(match name {
        "P-256" => &agreement::ECDH_P256,
        "P-384" => &agreement::ECDH_P384,
        "P-521" => &agreement::ECDH_P521,
        other => return Err(unknown("namedCurve", other)),
    })
}

/// A new pair of keys, as `{ pkcs8, spki }`.
fn generate(kind: &str, request: &Json) -> Result<Json, String> {
    const FAILED: &str = "the keys could not be made";

    let pair = |private: &[u8], public: PublicKeyX509Der| json!({ "pkcs8": STANDARD.encode(private), "spki": STANDARD.encode(public.as_ref()) });

    Ok(match kind {
        "RSA" => {
            let size = match request["modulusLength"].as_u64() {
                Some(2048) => KeySize::Rsa2048,
                Some(3072) => KeySize::Rsa3072,
                Some(4096) => KeySize::Rsa4096,
                Some(8192) => KeySize::Rsa8192,
                _ => return Err("modulusLength: must be 2048, 3072, 4096 or 8192".into()),
            };

            // The exponent that every key has had for decades, and the only one AWS-LC makes.
            if request["publicExponent"] != "AQAB" {
                return Err("publicExponent: only 65537 is supported".into());
            }

            let keys = rsa::KeyPair::generate(size).map_err(|_| FAILED)?;
            let private: Pkcs8V1Der = keys.as_der().map_err(|_| FAILED)?;

            pair(
                private.as_ref(),
                keys.public_key().as_der().map_err(|_| FAILED)?,
            )
        }
        "EC" => {
            let name = request["namedCurve"].as_str().unwrap_or_default();
            let keys = EcdsaKeyPair::generate(curve(name)?).map_err(|_| FAILED)?;

            pair(
                keys.to_pkcs8v1().map_err(|_| FAILED)?.as_ref(),
                keys.public_key().as_der().map_err(|_| FAILED)?,
            )
        }
        "Ed25519" => {
            let keys = Ed25519KeyPair::generate().map_err(|_| FAILED)?;

            pair(
                keys.to_pkcs8v1().map_err(|_| FAILED)?.as_ref(),
                keys.public_key().as_der().map_err(|_| FAILED)?,
            )
        }
        "X25519" => {
            let key = agreement::PrivateKey::generate(&agreement::X25519).map_err(|_| FAILED)?;
            let seed: Curve25519SeedBin = key.as_be_bytes().map_err(|_| FAILED)?;
            let public = key.compute_public_key().map_err(|_| FAILED)?;

            pair(
                &[&X25519_PKCS8[..], seed.as_ref()].concat(),
                public.as_der().map_err(|_| FAILED)?,
            )
        }
        other => return Err(unknown("type", other)),
    })
}

/// Signs with `{ name, hash, namedCurve, saltLength }`. An elliptic curve's signature is the
/// two numbers end to end, as the web has it.
fn sign(request: &Json, key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    const FAILED: &str = "the data could not be signed";

    let text = |name: &str| request[name].as_str().unwrap_or_default();
    let wrong = |error| format!("key: {error}");
    let random = SystemRandom::new();

    Ok(match text("name") {
        "ECDSA" => {
            let algorithm = match (text("namedCurve"), text("hash")) {
                ("P-256", "SHA-256") => &signature::ECDSA_P256_SHA256_FIXED_SIGNING,
                ("P-384", "SHA-384") => &signature::ECDSA_P384_SHA384_FIXED_SIGNING,
                ("P-521", "SHA-256") => &signature::ECDSA_P521_SHA256_FIXED_SIGNING,
                ("P-521", "SHA-384") => &signature::ECDSA_P521_SHA384_FIXED_SIGNING,
                ("P-521", "SHA-512") => &signature::ECDSA_P521_SHA512_FIXED_SIGNING,
                (curve, hash) => return Err(unpaired(curve, hash)),
            };

            EcdsaKeyPair::from_pkcs8(algorithm, key)
                .map_err(wrong)?
                .sign(&random, data)
                .map_err(|_| FAILED)?
                .as_ref()
                .to_vec()
        }
        "Ed25519" => Ed25519KeyPair::from_pkcs8(key)
            .map_err(wrong)?
            .sign(data)
            .as_ref()
            .to_vec(),
        name @ ("RSASSA-PKCS1-v1_5" | "RSA-PSS") => {
            let encoding = match (name, text("hash")) {
                ("RSASSA-PKCS1-v1_5", "SHA-256") => signature::RSA_PKCS1_SHA256,
                ("RSASSA-PKCS1-v1_5", "SHA-384") => signature::RSA_PKCS1_SHA384,
                ("RSASSA-PKCS1-v1_5", "SHA-512") => signature::RSA_PKCS1_SHA512,
                ("RSA-PSS", "SHA-256") => signature::RSA_PSS_SHA256,
                ("RSA-PSS", "SHA-384") => signature::RSA_PSS_SHA384,
                ("RSA-PSS", "SHA-512") => signature::RSA_PSS_SHA512,
                (_, hash) => return Err(unknown("hash", hash)),
            };
            let encoding = match (name, request["saltLength"].as_u64()) {
                ("RSA-PSS", Some(salt)) => {
                    encoding.copy_with_pss_salt_length(RsaPssSaltLength::Custom(salt as _))
                }
                _ => encoding,
            };
            let keys = rsa::KeyPair::from_pkcs8(key).map_err(wrong)?;
            let mut out = vec![0; keys.public_modulus_len()];

            keys.sign(&encoding, &random, data, &mut out)
                .map_err(|_| FAILED)?;

            out
        }
        other => return Err(unknown("name", other)),
    })
}

/// Whether a signature, of the kind [`sign`] makes, is good.
fn verify(request: &Json, key: &[u8], data: &[u8], signature: &[u8]) -> Result<bool, String> {
    let text = |name: &str| request[name].as_str().unwrap_or_default();

    // RSA-PSS with its salt length is made for this call, and dropped with it.
    let pss;
    let algorithm: &dyn signature::VerificationAlgorithm =
        match (text("name"), text("namedCurve"), text("hash")) {
            ("ECDSA", "P-256", "SHA-256") => &signature::ECDSA_P256_SHA256_FIXED,
            ("ECDSA", "P-384", "SHA-384") => &signature::ECDSA_P384_SHA384_FIXED,
            ("ECDSA", "P-521", "SHA-256") => &signature::ECDSA_P521_SHA256_FIXED,
            ("ECDSA", "P-521", "SHA-384") => &signature::ECDSA_P521_SHA384_FIXED,
            ("ECDSA", "P-521", "SHA-512") => &signature::ECDSA_P521_SHA512_FIXED,
            ("ECDSA", curve, hash) => return Err(unpaired(curve, hash)),
            ("Ed25519", ..) => &signature::ED25519,
            ("RSASSA-PKCS1-v1_5", _, "SHA-1") => {
                &signature::RSA_PKCS1_2048_8192_SHA1_FOR_LEGACY_USE_ONLY
            }
            ("RSASSA-PKCS1-v1_5", _, "SHA-256") => &signature::RSA_PKCS1_2048_8192_SHA256,
            ("RSASSA-PKCS1-v1_5", _, "SHA-384") => &signature::RSA_PKCS1_2048_8192_SHA384,
            ("RSASSA-PKCS1-v1_5", _, "SHA-512") => &signature::RSA_PKCS1_2048_8192_SHA512,
            ("RSA-PSS", _, hash) => {
                let algorithm = match hash {
                    "SHA-256" => signature::RSA_PSS_2048_8192_SHA256,
                    "SHA-384" => signature::RSA_PSS_2048_8192_SHA384,
                    "SHA-512" => signature::RSA_PSS_2048_8192_SHA512,
                    other => return Err(unknown("hash", other)),
                };

                pss = match request["saltLength"].as_u64() {
                    Some(salt) => {
                        algorithm.copy_with_pss_salt_length(RsaPssSaltLength::Custom(salt as _))
                    }
                    None => algorithm,
                };

                &pss
            }
            (name, _, hash) if name.starts_with("RSA") => return Err(unknown("hash", hash)),
            (name, ..) => return Err(unknown("name", name)),
        };

    Ok(algorithm.verify_sig(key, data, signature).is_ok())
}

// ponytail: AWS-LC signs in the web's form only with the hash made for the curve, which is
// what JWT's ES256, ES384 and ES512 are. Any other pairing needs the signature converted
// from DER here.
fn unpaired(curve: &str, hash: &str) -> String {
    format!("ECDSA on {curve} with {hash} is not supported")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Hex, as the standards print their examples, to the base64 that crosses.
    fn hex(hex: &str) -> String {
        let bytes: Vec<u8> = (0..hex.len())
            .step_by(2)
            .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).unwrap())
            .collect();

        STANDARD.encode(bytes)
    }

    fn text(text: &str) -> String {
        STANDARD.encode(text)
    }

    /// One operation: `rest` beside its name.
    fn ask(op: &str, mut rest: Json) -> Result<Json, String> {
        rest["op"] = json!(op);

        run(&rest)
    }

    #[test]
    fn what_needs_no_key_pair_is_as_the_standards_have_it() {
        // FIPS 180-2.
        assert_eq!(
            ask("digest", json!({ "hash": "SHA-256", "data": text("abc") })),
            Ok(json!(hex(
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
            )))
        );

        // RFC 4231, the second case.
        let signed = json!({
            "hash": "SHA-256",
            "key": text("Jefe"),
            "data": text("what do ya want for nothing?"),
        });
        let signature = hex("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        let mut checked = signed.clone();

        assert_eq!(ask("hmac", signed), Ok(json!(signature)));
        checked["signature"] = json!(signature);
        assert_eq!(ask("hmac", checked.clone()), Ok(json!(true)));
        checked["data"] = json!(text("what do ya want for something?"));
        assert_eq!(ask("hmac", checked), Ok(json!(false)));

        // RFC 6070, the second case.
        assert_eq!(
            ask(
                "pbkdf2",
                json!({
                    "hash": "SHA-1",
                    "key": text("password"),
                    "salt": text("salt"),
                    "iterations": 2,
                    "length": 20,
                })
            ),
            Ok(json!(hex("ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957")))
        );

        // RFC 5869, the first case.
        assert_eq!(
            ask(
                "hkdf",
                json!({
                    "hash": "SHA-256",
                    "key": hex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"),
                    "salt": hex("000102030405060708090a0b0c"),
                    "info": hex("f0f1f2f3f4f5f6f7f8f9"),
                    "length": 42,
                })
            ),
            Ok(json!(hex(concat!(
                "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf",
                "34007208d5b887185865"
            ))))
        );
    }

    #[test]
    fn aes_is_as_the_standards_have_it_and_undoes_itself() {
        let aes = |mode: &str, undo: bool, mut rest: Json| {
            rest["mode"] = json!(mode);
            rest["decrypt"] = json!(undo);

            ask("aes", rest)
        };

        // The second test case of the GCM specification: the tag follows what was encrypted.
        let zeros = hex("00000000000000000000000000000000");
        let sealed = hex("0388dace60b6a392f328c2b971b2fe78ab6e47d42cec13bdf53a67b21257bddf");
        let gcm = |data: &str| json!({ "key": zeros, "iv": hex("000000000000000000000000"), "data": data });

        assert_eq!(aes("GCM", false, gcm(&zeros)), Ok(json!(sealed)));
        assert_eq!(aes("GCM", true, gcm(&sealed)), Ok(json!(zeros)));
        assert!(aes("GCM", true, gcm(&sealed.replace('A', "B"))).is_err());

        // SP 800-38A, F.5.1.
        let key = hex("2b7e151628aed2a6abf7158809cf4f3c");
        let counter = hex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff");
        let ctr = |data: String, bits: u8| json!({ "key": key, "iv": counter, "length": bits, "data": data });
        let plain = hex("6bc1bee22e409f96e93d7e117393172a");
        let counted = hex("874d6191b620e3261bef6864990db6ce");

        assert_eq!(
            aes("CTR", false, ctr(plain.clone(), 64)),
            Ok(json!(counted))
        );
        assert_eq!(aes("CTR", true, ctr(counted, 64)), Ok(json!(plain)));

        // With four bits to count in and the count at its last, a second block has no number.
        assert!(aes("CTR", false, ctr(plain.clone(), 4)).is_ok());
        assert!(aes("CTR", false, ctr(hex(&"00".repeat(17)), 4)).is_err());

        // CBC pads to whole blocks, and gives back what it was given.
        let cbc = |data: String| json!({ "key": key, "iv": counter, "data": data });
        let Ok(Json::String(chained)) = aes("CBC", false, cbc(text("seventeen bytes!!"))) else {
            panic!("CBC did not encrypt");
        };

        assert_eq!(STANDARD.decode(&chained).unwrap().len(), 32);
        assert_eq!(
            aes("CBC", true, cbc(chained)),
            Ok(json!(text("seventeen bytes!!")))
        );

        // RFC 3394, 4.1.
        let wrapping = hex("000102030405060708090a0b0c0d0e0f");
        let wrapped = hex("1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5");
        let kw = |data: String| json!({ "key": wrapping, "data": data });
        let secret = hex("00112233445566778899aabbccddeeff");

        assert_eq!(aes("KW", false, kw(secret.clone())), Ok(json!(wrapped)));
        assert_eq!(aes("KW", true, kw(wrapped)), Ok(json!(secret)));
    }

    #[test]
    fn keys_that_are_made_here_sign_agree_and_encrypt() {
        let made = |rest: Json| ask("generate", rest).unwrap();
        let data = text("héllo");

        for (keys, how) in [
            (
                made(json!({ "type": "EC", "namedCurve": "P-256" })),
                json!({ "name": "ECDSA", "namedCurve": "P-256", "hash": "SHA-256" }),
            ),
            (
                made(json!({ "type": "EC", "namedCurve": "P-384" })),
                json!({ "name": "ECDSA", "namedCurve": "P-384", "hash": "SHA-384" }),
            ),
            (
                made(json!({ "type": "EC", "namedCurve": "P-521" })),
                json!({ "name": "ECDSA", "namedCurve": "P-521", "hash": "SHA-512" }),
            ),
            (
                made(json!({ "type": "Ed25519" })),
                json!({ "name": "Ed25519" }),
            ),
            (
                made(json!({ "type": "RSA", "modulusLength": 2048, "publicExponent": "AQAB" })),
                json!({ "name": "RSASSA-PKCS1-v1_5", "hash": "SHA-256" }),
            ),
            (
                made(json!({ "type": "RSA", "modulusLength": 2048, "publicExponent": "AQAB" })),
                json!({ "name": "RSA-PSS", "hash": "SHA-256", "saltLength": 20 }),
            ),
        ] {
            let mut signing = how.clone();

            signing["key"] = keys["pkcs8"].clone();
            signing["data"] = json!(data);

            let signature = ask("sign", signing).unwrap_or_else(|error| panic!("{how}: {error}"));
            let mut checking = how.clone();

            checking["key"] = keys["spki"].clone();
            checking["data"] = json!(data);
            checking["signature"] = signature;
            assert_eq!(ask("verify", checking.clone()), Ok(json!(true)), "{how}");
            checking["data"] = json!(text("hello"));
            assert_eq!(ask("verify", checking), Ok(json!(false)), "{how}");
        }

        // Two ends that each have their own key and the other's public one agree on a secret.
        // A private key says what its public half is.
        for kind in ["Ed25519", "X25519"] {
            let keys = made(json!({ "type": kind }));

            assert_eq!(
                ask("public", json!({ "type": kind, "key": keys["pkcs8"] })),
                Ok(keys["spki"].clone()),
                "{kind}"
            );
        }

        for curve in ["P-256", "P-384", "P-521", "X25519"] {
            let pair = || match curve {
                "X25519" => made(json!({ "type": "X25519" })),
                _ => made(json!({ "type": "EC", "namedCurve": curve })),
            };
            let (here, there) = (pair(), pair());
            let agreed = |mine: &Json, theirs: &Json| {
                ask(
                    "derive",
                    json!({ "namedCurve": curve, "key": mine["pkcs8"], "public": theirs["spki"] }),
                )
            };

            assert!(agreed(&here, &there).is_ok(), "{curve}");
            assert_eq!(agreed(&here, &there), agreed(&there, &here), "{curve}");
        }

        // What a public key encrypts only its private key reads, and only under the same label.
        let keys = made(json!({ "type": "RSA", "modulusLength": 2048, "publicExponent": "AQAB" }));
        let oaep = |undo: bool, key: &Json, data: &Json, label: &str| {
            ask(
                "oaep",
                json!({ "decrypt": undo, "hash": "SHA-256", "key": key, "data": data, "label": text(label) }),
            )
        };
        let sealed = oaep(false, &keys["spki"], &json!(data), "label").unwrap();

        assert_eq!(
            oaep(true, &keys["pkcs8"], &sealed, "label"),
            Ok(json!(data))
        );
        assert!(oaep(true, &keys["pkcs8"], &sealed, "other").is_err());
    }
}
