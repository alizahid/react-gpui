// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { JsonProp } from "@peculiar/json-schema";
import * as core from "webcrypto-core";
import { JsonBase64UrlConverter } from "../../converters";
import { SymmetricKey } from "../../keys";

export class AesCryptoKey extends SymmetricKey {
  declare public algorithm: AesKeyAlgorithm;

  declare public data: Uint8Array;

  public override get alg() {
    switch (this.algorithm.name.toUpperCase()) {
      case "AES-CBC":
        return `A${this.algorithm.length}CBC`;
      case "AES-CTR":
        return `A${this.algorithm.length}CTR`;
      case "AES-GCM":
        return `A${this.algorithm.length}GCM`;
      case "AES-KW":
        return `A${this.algorithm.length}KW`;
      default:
        throw new core.AlgorithmError("Unsupported algorithm name");
    }
  }

  public override set alg(value: string) {
    // nothing, cause set is needed for json-schema, but is not used by module
  }
}

JsonProp({
  name: "k",
  converter: JsonBase64UrlConverter,
})(AesCryptoKey.prototype, "data");
