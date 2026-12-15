/// <reference path="./vendor/typescript/webcrypto.d.ts" />

// The globals an app has once `@react-gpui/crypto` is among its dependencies. react-gpui tells
// TypeScript of them in the app's `react-gpui-env.d.ts`.

interface Crypto {
  /**
   * Peculiar's, with the host doing the cryptography. Not everything the standard allows is
   * here: AES-GCM takes an iv of 12 bytes and a tag of 128 bits, ECDSA signs with the hash made
   * for its curve, and RSA keys are made with the exponent 65537.
   */
  readonly subtle: SubtleCrypto
}

declare const CryptoKey: {
  prototype: CryptoKey
  new (): CryptoKey
}
