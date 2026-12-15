// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { CryptoKey } from "../../keys";

export class Ed25519CryptoKey extends CryptoKey {
  constructor(algorithm: Algorithm, extractable: boolean, usages: KeyUsage[], data: Uint8Array) {
    super();
    this.algorithm = algorithm;
    this.extractable = extractable;
    this.usages = usages;
    this.data = data;
  }

  public toJWK(): JsonWebKey | Promise<JsonWebKey> {
    return this.baseJWK();
  }

  protected baseJWK(): JsonWebKey {
    return {
      kty: "OKP",
      crv: this.algorithm.name,
      key_ops: this.usages,
      ext: this.extractable,
    };
  }
}
