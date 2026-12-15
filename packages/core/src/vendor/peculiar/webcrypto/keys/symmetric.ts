// From @peculiar/webcrypto 2.0.0 (MIT, see ../../LICENSE), changed to ask the host where it called Node.
import { CryptoKey } from "./key";

export class SymmetricKey extends CryptoKey {
  public override readonly kty = "oct";
  public override readonly type = "secret" as const;
}
