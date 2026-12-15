// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { JsonParser, JsonSerializer } from "@peculiar/json-schema";
import { assertBufferSource, toArrayBuffer, toUint8Array } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { CryptoKey } from "../../keys";
import { host, random } from "../../host";
import { AesCryptoKey } from "./key";

export class AesCrypto {
  public static async generateKey(algorithm: AesKeyGenParams, extractable: boolean, keyUsages: KeyUsage[]): Promise<AesCryptoKey> {
    const key = new AesCryptoKey();
    key.algorithm = algorithm;
    key.extractable = extractable;
    key.usages = keyUsages;
    key.data = random(algorithm.length >> 3);

    return key;
  }

  public static async exportKey(format: string, key: AesCryptoKey): Promise<JsonWebKey | ArrayBuffer> {
    if (!(key instanceof AesCryptoKey)) {
      throw new Error("key: Is not AesCryptoKey");
    }

    switch (format.toLowerCase()) {
      case "jwk":
        return JsonSerializer.toJSON(key);
      case "raw":
        return toArrayBuffer(key.data);
      default:
        throw new core.OperationError("format: Must be 'jwk' or 'raw'");
    }
  }

  public static async importKey(format: string, keyData: JsonWebKey | ArrayBuffer, algorithm: any, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKey> {
    let key: AesCryptoKey;

    switch (format.toLowerCase()) {
      case "jwk":
        key = JsonParser.fromJSON(keyData, { targetSchema: AesCryptoKey });
        break;
      case "raw":
        assertBufferSource(keyData);
        key = new AesCryptoKey();
        key.data = new Uint8Array(toUint8Array(keyData));
        break;
      default:
        throw new core.OperationError("format: Must be 'jwk' or 'raw'");
    }

    key.algorithm = algorithm;
    key.algorithm.length = key.data.length << 3;
    key.extractable = extractable;
    key.usages = keyUsages;

    // check key length
    switch (key.algorithm.length) {
      case 128:
      case 192:
      case 256:
        break;
      default:
        throw new core.OperationError("keyData: Is wrong key length");
    }

    return key;
  }

  public static async encrypt(algorithm: Algorithm, key: AesCryptoKey, data: Uint8Array): Promise<ArrayBuffer> {
    switch (algorithm.name.toUpperCase()) {
      case "AES-CBC":
        return this.encryptAesCBC(algorithm as AesCbcParams, key, data);
      case "AES-CTR":
        return this.encryptAesCTR(algorithm as AesCtrParams, key, data);
      case "AES-GCM":
        return this.encryptAesGCM(algorithm as AesGcmParams, key, data);
      case "AES-KW":
        return this.encryptAesKW(algorithm as AesKeyAlgorithm, key, data);
      default:
        throw new core.OperationError("algorithm: Is not recognized");
    }
  }

  public static async decrypt(algorithm: Algorithm, key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer> {
    if (!(key instanceof AesCryptoKey)) {
      throw new Error("key: Is not AesCryptoKey");
    }

    switch (algorithm.name.toUpperCase()) {
      case "AES-CBC":
        return this.decryptAesCBC(algorithm as AesCbcParams, key, data);
      case "AES-CTR":
        return this.decryptAesCTR(algorithm as AesCtrParams, key, data);
      case "AES-GCM":
        return this.decryptAesGCM(algorithm as AesGcmParams, key, data);
      case "AES-KW":
        return this.decryptAesKW(algorithm as AesKeyAlgorithm, key, data);
      default:
        throw new core.OperationError("algorithm: Is not recognized");
    }
  }

  public static async encryptAesCBC(algorithm: AesCbcParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "CBC", decrypt: false, key: key.data, iv: algorithm.iv, data }));
  }

  public static async decryptAesCBC(algorithm: AesCbcParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "CBC", decrypt: true, key: key.data, iv: algorithm.iv, data }));
  }

  public static async encryptAesCTR(algorithm: AesCtrParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "CTR", decrypt: false, key: key.data, iv: algorithm.counter, length: algorithm.length, data }));
  }

  public static async decryptAesCTR(algorithm: AesCtrParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "CTR", decrypt: true, key: key.data, iv: algorithm.counter, length: algorithm.length, data }));
  }

  public static async encryptAesGCM(algorithm: AesGcmParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "GCM", decrypt: false, key: key.data, iv: algorithm.iv, data, aad: algorithm.additionalData, tagLength: algorithm.tagLength }));
  }

  public static async decryptAesGCM(algorithm: AesGcmParams, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "GCM", decrypt: true, key: key.data, iv: algorithm.iv, data, aad: algorithm.additionalData, tagLength: algorithm.tagLength }));
  }

  public static async encryptAesKW(algorithm: Algorithm, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "KW", decrypt: false, key: key.data, data }));
  }

  public static async decryptAesKW(algorithm: Algorithm, key: AesCryptoKey, data: Uint8Array) {
    return toArrayBuffer(await host("aes", { mode: "KW", decrypt: true, key: key.data, data }));
  }
}
