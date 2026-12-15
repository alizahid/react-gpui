// From @peculiar/webcrypto 2.0.0 (MIT, see ../../../LICENSE), changed to ask the host where it called Node.
import { toArrayBuffer } from "@peculiar/utils";
import { host } from "../../host";

export class ShaCrypto {
  /**
   * Returns size of the hash algorithm in bits
   * @param algorithm Hash algorithm
   * @throws Throws Error if an unrecognized name
   */
  public static size(algorithm: Algorithm) {
    switch (algorithm.name.toUpperCase()) {
      case "SHA-1":
        return 160;
      case "SHA-256":
        return 256;
      case "SHA-384":
        return 384;
      case "SHA-512":
        return 512;
      default:
        throw new Error("Unrecognized name");
    }
  }

  /**
   * Returns the hash name the host takes from WebCrypto algorithm
   * @param algorithm WebCRypto algorithm
   * @throws Throws Error if an unrecognized name
   */
  public static getAlgorithmName(algorithm: Algorithm): string {
    switch (algorithm.name.toUpperCase()) {
      case "SHA-1":
        return "SHA-1";
      case "SHA-256":
        return "SHA-256";
      case "SHA-384":
        return "SHA-384";
      case "SHA-512":
        return "SHA-512";
      default:
        throw new Error("Unrecognized name");
    }
  }

  public static async digest(algorithm: Algorithm, data: ArrayBuffer) {
    const hash = this.getAlgorithmName(algorithm);
    return toArrayBuffer(await host("digest", { hash, data }));
  }
}
