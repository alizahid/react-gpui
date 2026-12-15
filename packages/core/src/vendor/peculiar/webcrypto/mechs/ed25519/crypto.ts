// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { AsnConvert } from "@peculiar/asn1-schema";
import { assertBufferSource, convert, toArrayBuffer, toUint8Array } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { CryptoKey } from "../../keys";
import { host } from "../../host";
import { Ed25519CryptoKey } from "./crypto_key";
import { Ed25519PrivateKey } from "./private_key";
import { Ed25519PublicKey } from "./public_key";

export class Ed25519Crypto {
  public static privateKeyUsages: KeyUsage[] = ["sign", "deriveBits", "deriveKey"];
  public static publicKeyUsages: KeyUsage[] = ["verify"];

  public static async generateKey(algorithm: Algorithm, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKeyPair> {
    const type = algorithm.name.toLowerCase() as "ed25519";
    const keyAlg = { name: type === "ed25519" ? "Ed25519" : "X25519" };
    const keys = await host<{ pkcs8: Uint8Array; spki: Uint8Array }>("generate", { type: keyAlg.name });

    const privateKeyUsages = keyUsages.filter((usage) => this.privateKeyUsages.includes(usage));
    const publicKeyUsages = keyUsages.filter((usage) => this.publicKeyUsages.includes(usage));
    return {
      privateKey: new Ed25519PrivateKey(keyAlg, extractable, privateKeyUsages, keys.pkcs8),
      publicKey: new Ed25519PublicKey(keyAlg, true, publicKeyUsages, keys.spki),
    };
  }

  public static async sign(algorithm: Algorithm, key: Ed25519PrivateKey, data: Uint8Array): Promise<ArrayBuffer> {
    const signature = await host("sign", { name: "Ed25519", key: key.data, data });

    return toArrayBuffer(signature);
  }

  public static async verify(algorithm: Algorithm, key: Ed25519PublicKey, signature: Uint8Array, data: Uint8Array): Promise<boolean> {
    return host<boolean>("verify", { name: "Ed25519", key: key.data, data, signature });
  }

  public static async exportKey(format: KeyFormat, key: Ed25519CryptoKey): Promise<JsonWebKey | ArrayBuffer> {
    switch (format) {
      case "jwk":
        return key.toJWK();
      case "pkcs8": {
        return toArrayBuffer(key.data);
      }
      case "spki": {
        return toArrayBuffer(key.data);
      }
      case "raw": {
        const jwk = await key.toJWK();
        return toArrayBuffer(convert.decode("base64url", jwk.x!));
      }
      default:
        return Promise.reject(new core.OperationError("format: Must be 'jwk', 'raw', pkcs8' or 'spki'"));
    }
  }

  public static async importKey(format: KeyFormat, keyData: JsonWebKey | ArrayBuffer, algorithm: Algorithm, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKey> {
    switch (format) {
      case "jwk": {
        const jwk = keyData as JsonWebKey;
        if (jwk.d) {
          // private key
          const privateData = new core.asn1.EdPrivateKey();
          privateData.value = toArrayBuffer(convert.decode("base64url", jwk.d));
          const pkcs8 = new core.asn1.PrivateKeyInfo();
          pkcs8.privateKeyAlgorithm.algorithm = algorithm.name.toLowerCase() === "ed25519" ? core.asn1.idEd25519 : core.asn1.idX25519;
          pkcs8.privateKey = AsnConvert.serialize(privateData);
          const raw = AsnConvert.serialize(pkcs8);
          return new Ed25519PrivateKey(algorithm, extractable, keyUsages, new Uint8Array(raw));
        } else if (jwk.x) {
          // public key
          const spki = new core.asn1.PublicKeyInfo();
          spki.publicKeyAlgorithm.algorithm = algorithm.name.toLowerCase() === "ed25519" ? core.asn1.idEd25519 : core.asn1.idX25519;
          spki.publicKey = toArrayBuffer(convert.decode("base64url", jwk.x));
          return new Ed25519PublicKey(algorithm, extractable, keyUsages, new Uint8Array(AsnConvert.serialize(spki)));
        } else {
          throw new core.OperationError("keyData: Cannot import JWK. 'd' or 'x' must be presented");
        }
      }
      case "pkcs8": {
        assertBufferSource(keyData);
        return new Ed25519PrivateKey(algorithm, extractable, keyUsages, new Uint8Array(toUint8Array(keyData)));
      }
      case "spki": {
        assertBufferSource(keyData);
        return new Ed25519PublicKey(algorithm, extractable, keyUsages, new Uint8Array(toUint8Array(keyData)));
      }
      case "raw": {
        assertBufferSource(keyData);
        const raw = toArrayBuffer(keyData);
        const spki = new core.asn1.PublicKeyInfo();
        spki.publicKeyAlgorithm.algorithm = algorithm.name.toLowerCase() === "ed25519" ? core.asn1.idEd25519 : core.asn1.idX25519;
        spki.publicKey = raw;
        return new Ed25519PublicKey(algorithm, extractable, keyUsages, new Uint8Array(AsnConvert.serialize(spki)));
      }
      default:
        return Promise.reject(new core.OperationError("format: Must be 'jwk', 'raw', pkcs8' or 'spki'"));
    }
  }
}
