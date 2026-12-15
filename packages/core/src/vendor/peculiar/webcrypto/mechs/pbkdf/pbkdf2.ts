// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { assertBufferSource, toArrayBuffer, toUint8Array } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { host } from "../../host";
import { ShaCrypto } from "../sha";
import { setCryptoKey, getCryptoKey } from "../storage";
import { PbkdfCryptoKey } from "./key";

export class Pbkdf2Provider extends core.Pbkdf2Provider {
  public async onDeriveBits(algorithm: Pbkdf2Params, baseKey: PbkdfCryptoKey, length: number): Promise<ArrayBuffer> {
    const salt = toUint8Array(algorithm.salt);
    const hash = ShaCrypto.getAlgorithmName(algorithm.hash as Algorithm);
    return toArrayBuffer(await host("pbkdf2", { hash, key: getCryptoKey(baseKey).data, salt, iterations: algorithm.iterations, length: length >> 3 }));
  }

  public async onImportKey(format: KeyFormat, keyData: JsonWebKey | ArrayBuffer, algorithm: Algorithm, extractable: boolean, keyUsages: KeyUsage[]): Promise<CryptoKey> {
    if (format === "raw") {
      assertBufferSource(keyData);
      const key = new PbkdfCryptoKey();
      key.data = new Uint8Array(toUint8Array(keyData));
      key.algorithm = { name: this.name };
      key.extractable = false;
      key.usages = keyUsages;
      return setCryptoKey(key);
    }
    throw new core.OperationError("format: Must be 'raw'");
  }

  public override checkCryptoKey(key: CryptoKey, keyUsage?: KeyUsage) {
    super.checkCryptoKey(key, keyUsage);
    if (!(getCryptoKey(key) instanceof PbkdfCryptoKey)) {
      throw new TypeError("key: Is not PBKDF CryptoKey");
    }
  }
}
