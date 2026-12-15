// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { toArrayBuffer, toUint8Array } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { host } from "../../host";
import { ShaCrypto } from "../sha/crypto";
import { setCryptoKey, getCryptoKey } from "../storage";
import { RsaCrypto } from "./crypto";
import { RsaPrivateKey } from "./private_key";
import { RsaPublicKey } from "./public_key";

export class RsaOaepProvider extends core.RsaOaepProvider {
  public async onGenerateKey(algorithm: RsaHashedKeyGenParams, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKeyPair> {
    const keys = await RsaCrypto.generateKey(
      {
        ...algorithm,
        name: this.name,
      },
      extractable,
      keyUsages,
    );

    return {
      privateKey: setCryptoKey(keys.privateKey as RsaPrivateKey),
      publicKey: setCryptoKey(keys.publicKey as RsaPublicKey),
    };
  }

  public async onEncrypt(algorithm: RsaOaepParams, key: RsaPublicKey, data: ArrayBuffer): Promise<ArrayBuffer> {
    const internalKey = getCryptoKey(key) as RsaPublicKey;
    const dataView = toUint8Array(data);
    const keySize = Math.ceil(internalKey.algorithm.modulusLength >> 3);
    const hashSize = ShaCrypto.size(internalKey.algorithm.hash) >> 3;
    const dataLength = dataView.byteLength;

    if (dataLength > keySize - 2 * hashSize - 2) {
      throw new Error("Data too large");
    }

    const pkcs0 = await host("oaep", { decrypt: false, hash: ShaCrypto.getAlgorithmName(internalKey.algorithm.hash), key: internalKey.data, data: dataView, label: algorithm.label });

    return toArrayBuffer(pkcs0);
  }

  public async onDecrypt(algorithm: RsaOaepParams, key: RsaPrivateKey, data: ArrayBuffer): Promise<ArrayBuffer> {
    const internalKey = getCryptoKey(key) as RsaPrivateKey;
    const keySize = Math.ceil(internalKey.algorithm.modulusLength >> 3);
    const dataLength = data.byteLength;

    if (dataLength !== keySize) {
      throw new Error("Bad data");
    }

    const pkcs0 = await host("oaep", { decrypt: true, hash: ShaCrypto.getAlgorithmName(internalKey.algorithm.hash), key: internalKey.data, data: toUint8Array(data), label: algorithm.label });

    return toArrayBuffer(pkcs0);
  }

  public async onExportKey(format: KeyFormat, key: CryptoKey): Promise<JsonWebKey | ArrayBuffer> {
    return RsaCrypto.exportKey(format, getCryptoKey(key));
  }

  public async onImportKey(format: KeyFormat, keyData: JsonWebKey | ArrayBuffer, algorithm: RsaHashedImportParams, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKey> {
    const key = await RsaCrypto.importKey(
      format,
      keyData,
      {
        ...algorithm,
        name: this.name,
      },
      extractable,
      keyUsages,
    );
    return setCryptoKey(key);
  }

  public override checkCryptoKey(key: CryptoKey, keyUsage?: KeyUsage) {
    super.checkCryptoKey(key, keyUsage);
    const internalKey = getCryptoKey(key);
    if (!(internalKey instanceof RsaPrivateKey || internalKey instanceof RsaPublicKey)) {
      throw new TypeError("key: Is not RSA CryptoKey");
    }
  }
}
