// From @peculiar/webcrypto 2.0.0 (MIT, see ../../LICENSE), changed to ask the host where it called Node.
import { CryptoKey } from "./key";

export abstract class AsymmetricKey extends CryptoKey {
  public abstract override type: "public" | "private";
}
