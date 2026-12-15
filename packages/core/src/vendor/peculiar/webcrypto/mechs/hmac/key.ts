// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { JsonProp } from "@peculiar/json-schema";
import { JsonBase64UrlConverter } from "../../converters";
import { CryptoKey } from "../../keys";

export class HmacCryptoKey extends CryptoKey {
  declare public data: Uint8Array;

  declare public algorithm: HmacKeyAlgorithm;

  protected override get alg() {
    const hash = this.algorithm.hash.name.toUpperCase();
    return `HS${hash.replace("SHA-", "")}`;
  }

  protected override set alg(value: string) {
    // nothing, cause set is needed for json-schema, but is not used by module
  }
}

JsonProp({
  name: "k",
  converter: JsonBase64UrlConverter,
})(HmacCryptoKey.prototype, "data");
