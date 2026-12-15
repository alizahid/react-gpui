// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { AsnConvert } from "@peculiar/asn1-schema";
import { convert } from "@peculiar/utils";
import * as core from "webcrypto-core";
import { host } from "../../host";
import { Ed25519CryptoKey } from "./crypto_key";

export class Ed25519PrivateKey extends Ed25519CryptoKey {
  public override type = "private" as const;

  // Asynchronous here: the public key (`x`) that a private key's JWK holds is worked out by the
  // host, as upstream had Node work it out.
  public override async toJWK(): Promise<JsonWebKey> {
    const spki = await host("public", { type: this.algorithm.name, key: this.data });
    const x = AsnConvert.parse(spki, core.asn1.PublicKeyInfo).publicKey;
    const pkcs8 = AsnConvert.parse(this.data, core.asn1.PrivateKeyInfo);
    const d = AsnConvert.parse(pkcs8.privateKey, core.asn1.EdPrivateKey).value;
    return {
      ...this.baseJWK(),
      x: convert.encode("base64url", x),
      d: convert.encode("base64url", d),
    };
  }
}
