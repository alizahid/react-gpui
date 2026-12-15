// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { AsnConvert } from "@peculiar/asn1-schema";
import { convert } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { Ed25519CryptoKey } from "./crypto_key";

export class Ed25519PublicKey extends Ed25519CryptoKey {
  public override type = "public" as const;

  public override toJWK(): JsonWebKey {
    const x = AsnConvert.parse(this.data, core.asn1.PublicKeyInfo).publicKey;

    return {
      ...this.baseJWK(),
      x: convert.encode("base64url", x),
    };
  }
}
