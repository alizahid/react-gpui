// From @peculiar/webcrypto 2.0.0 (MIT, see ../../LICENSE), changed to ask the host where it called Node.
import { JsonProp, JsonPropTypes } from "@peculiar/json-schema";
import * as core from "webcrypto-core";

export class CryptoKey extends core.CryptoKey {
  public data: Uint8Array = new Uint8Array(0);

  public override algorithm: KeyAlgorithm = { name: "" };

  public override extractable = false;

  public override type: KeyType = "secret";

  public override usages: KeyUsage[] = [];

  protected kty = "oct";

  // An accessor, not a field: with ES2022 class fields an own `alg` property would hide
  // the getters of AesCryptoKey, DesCryptoKey and HmacCryptoKey, so JWK export got "".
  protected get alg(): string {
    return "";
  }

  protected set alg(_value: string) {
    // json-schema assigns `alg` on import; the value is derived from the algorithm
  }
}

JsonProp({
  name: "ext",
  type: JsonPropTypes.Boolean,
  optional: true,
})(CryptoKey.prototype, "extractable");

JsonProp({
  name: "key_ops",
  type: JsonPropTypes.String,
  repeated: true,
  optional: true,
})(CryptoKey.prototype, "usages");

JsonProp({ type: JsonPropTypes.String })(CryptoKey.prototype, "kty" as never);

JsonProp({
  type: JsonPropTypes.String,
  optional: true,
})(CryptoKey.prototype, "alg" as never);
