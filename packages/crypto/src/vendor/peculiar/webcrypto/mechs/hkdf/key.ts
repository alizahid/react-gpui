// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { CryptoKey } from "../../keys";

export class HkdfCryptoKey extends CryptoKey {
  declare public data: Uint8Array;

  declare public algorithm: KeyAlgorithm;
}
