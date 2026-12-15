// From @peculiar/webcrypto 2.0.0 (MIT, see ../LICENSE), changed to ask the host where it called Node.
import * as core from "webcrypto-core";
import {
  AesCbcProvider,
  AesCtrProvider,
  AesGcmProvider,
  AesKwProvider,
  EcdhProvider,
  EcdsaProvider,
  HkdfProvider,
  Ed25519Provider,
  X25519Provider,
  HmacProvider,
  Pbkdf2Provider,
  RsaOaepProvider,
  RsaPssProvider,
  RsaSsaProvider,
  Sha1Provider,
  Sha256Provider,
  Sha384Provider,
  Sha512Provider,
} from "./mechs";

export class SubtleCrypto extends core.SubtleCrypto {
  constructor() {
    super();

    // #region AES
    this.providers.set(new AesCbcProvider());
    this.providers.set(new AesCtrProvider());
    this.providers.set(new AesGcmProvider());
    this.providers.set(new AesKwProvider());
    // #endregion

    // #region RSA
    this.providers.set(new RsaSsaProvider());
    this.providers.set(new RsaPssProvider());
    this.providers.set(new RsaOaepProvider());
    // #endregion

    // #region EC
    this.providers.set(new EcdsaProvider());
    this.providers.set(new EcdhProvider());
    // #endregion

    // #region SHA
    this.providers.set(new Sha1Provider());
    this.providers.set(new Sha256Provider());
    this.providers.set(new Sha384Provider());
    this.providers.set(new Sha512Provider());
    // #endregion

    // #region PBKDF
    this.providers.set(new Pbkdf2Provider());
    // #endregion

    // #region HMAC
    this.providers.set(new HmacProvider());
    // #endregion

    // #region HKDF
    this.providers.set(new HkdfProvider());
    // #endregion

    this.providers.set(new Ed25519Provider());
    this.providers.set(new X25519Provider());
  }
}
