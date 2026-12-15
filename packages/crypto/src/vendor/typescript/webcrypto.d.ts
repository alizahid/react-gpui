// The WebCrypto declarations from TypeScript 5.9.3's `lib.dom.d.ts` (Apache-2.0, see ./LICENSE),
// here because the project does not load the DOM library.

interface AesCbcParams extends Algorithm {
  iv: BufferSource
}

interface AesCtrParams extends Algorithm {
  counter: BufferSource
  length: number
}

interface AesDerivedKeyParams extends Algorithm {
  length: number
}

interface AesGcmParams extends Algorithm {
  additionalData?: BufferSource
  iv: BufferSource
  tagLength?: number
}

interface AesKeyAlgorithm extends KeyAlgorithm {
  length: number
}

interface AesKeyGenParams extends Algorithm {
  length: number
}

interface Algorithm {
  name: string
}

interface CryptoKeyPair {
  privateKey: CryptoKey
  publicKey: CryptoKey
}

interface EcKeyAlgorithm extends KeyAlgorithm {
  namedCurve: NamedCurve
}

interface EcKeyGenParams extends Algorithm {
  namedCurve: NamedCurve
}

interface EcKeyImportParams extends Algorithm {
  namedCurve: NamedCurve
}

interface EcdhKeyDeriveParams extends Algorithm {
  public: CryptoKey
}

interface EcdsaParams extends Algorithm {
  hash: HashAlgorithmIdentifier
}

interface HkdfParams extends Algorithm {
  hash: HashAlgorithmIdentifier
  info: BufferSource
  salt: BufferSource
}

interface HmacImportParams extends Algorithm {
  hash: HashAlgorithmIdentifier
  length?: number
}

interface HmacKeyAlgorithm extends KeyAlgorithm {
  hash: KeyAlgorithm
  length: number
}

interface HmacKeyGenParams extends Algorithm {
  hash: HashAlgorithmIdentifier
  length?: number
}

interface JsonWebKey {
  alg?: string
  crv?: string
  d?: string
  dp?: string
  dq?: string
  e?: string
  ext?: boolean
  k?: string
  key_ops?: string[]
  kty?: string
  n?: string
  oth?: RsaOtherPrimesInfo[]
  p?: string
  q?: string
  qi?: string
  use?: string
  x?: string
  y?: string
}

interface KeyAlgorithm {
  name: string
}

interface Pbkdf2Params extends Algorithm {
  hash: HashAlgorithmIdentifier
  iterations: number
  salt: BufferSource
}

interface RsaHashedImportParams extends Algorithm {
  hash: HashAlgorithmIdentifier
}

interface RsaHashedKeyAlgorithm extends RsaKeyAlgorithm {
  hash: KeyAlgorithm
}

interface RsaHashedKeyGenParams extends RsaKeyGenParams {
  hash: HashAlgorithmIdentifier
}

interface RsaKeyAlgorithm extends KeyAlgorithm {
  modulusLength: number
  publicExponent: BigInteger
}

interface RsaKeyGenParams extends Algorithm {
  modulusLength: number
  publicExponent: BigInteger
}

interface RsaOaepParams extends Algorithm {
  label?: BufferSource
}

interface RsaOtherPrimesInfo {
  d?: string
  r?: string
  t?: string
}

interface RsaPssParams extends Algorithm {
  saltLength: number
}

/**
 * The **`CryptoKey`** interface of the Web Crypto API represents a cryptographic key obtained from one of the SubtleCrypto methods SubtleCrypto.generateKey, SubtleCrypto.deriveKey, SubtleCrypto.importKey, or SubtleCrypto.unwrapKey.
 * Available only in secure contexts.
 *
 * [MDN Reference](https://developer.mozilla.org/docs/Web/API/CryptoKey)
 */
interface CryptoKey {
  /**
   * The read-only **`algorithm`** property of the CryptoKey interface returns an object describing the algorithm for which this key can be used, and any associated extra parameters.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/CryptoKey/algorithm)
   */
  readonly algorithm: KeyAlgorithm
  /**
   * The read-only **`extractable`** property of the CryptoKey interface indicates whether or not the key may be extracted using `SubtleCrypto.exportKey()` or `SubtleCrypto.wrapKey()`.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/CryptoKey/extractable)
   */
  readonly extractable: boolean
  /**
   * The read-only **`type`** property of the CryptoKey interface indicates which kind of key is represented by the object.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/CryptoKey/type)
   */
  readonly type: KeyType
  /**
   * The read-only **`usages`** property of the CryptoKey interface indicates what can be done with the key.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/CryptoKey/usages)
   */
  readonly usages: KeyUsage[]
}

/**
 * The **`SubtleCrypto`** interface of the Web Crypto API provides a number of low-level cryptographic functions.
 * Available only in secure contexts.
 *
 * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto)
 */
interface SubtleCrypto {
  /**
   * The **`decrypt()`** method of the SubtleCrypto interface decrypts some encrypted data.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/decrypt)
   */
  decrypt(
    algorithm:
      | AlgorithmIdentifier
      | RsaOaepParams
      | AesCtrParams
      | AesCbcParams
      | AesGcmParams,
    key: CryptoKey,
    data: BufferSource
  ): Promise<ArrayBuffer>
  /**
   * The **`deriveBits()`** method of the key.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/deriveBits)
   */
  deriveBits(
    algorithm:
      | AlgorithmIdentifier
      | EcdhKeyDeriveParams
      | HkdfParams
      | Pbkdf2Params,
    baseKey: CryptoKey,
    length?: number | null
  ): Promise<ArrayBuffer>
  /**
   * The **`deriveKey()`** method of the SubtleCrypto interface can be used to derive a secret key from a master key.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/deriveKey)
   */
  deriveKey(
    algorithm:
      | AlgorithmIdentifier
      | EcdhKeyDeriveParams
      | HkdfParams
      | Pbkdf2Params,
    baseKey: CryptoKey,
    derivedKeyType:
      | AlgorithmIdentifier
      | AesDerivedKeyParams
      | HmacImportParams
      | HkdfParams
      | Pbkdf2Params,
    extractable: boolean,
    keyUsages: KeyUsage[]
  ): Promise<CryptoKey>
  /**
   * The **`digest()`** method of the SubtleCrypto interface generates a _digest_ of the given data, using the specified hash function.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/digest)
   */
  digest(
    algorithm: AlgorithmIdentifier,
    data: BufferSource
  ): Promise<ArrayBuffer>
  /**
   * The **`encrypt()`** method of the SubtleCrypto interface encrypts data.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/encrypt)
   */
  encrypt(
    algorithm:
      | AlgorithmIdentifier
      | RsaOaepParams
      | AesCtrParams
      | AesCbcParams
      | AesGcmParams,
    key: CryptoKey,
    data: BufferSource
  ): Promise<ArrayBuffer>
  /**
   * The **`exportKey()`** method of the SubtleCrypto interface exports a key: that is, it takes as input a CryptoKey object and gives you the key in an external, portable format.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/exportKey)
   */
  exportKey(format: 'jwk', key: CryptoKey): Promise<JsonWebKey>
  exportKey(
    format: Exclude<KeyFormat, 'jwk'>,
    key: CryptoKey
  ): Promise<ArrayBuffer>
  exportKey(
    format: KeyFormat,
    key: CryptoKey
  ): Promise<ArrayBuffer | JsonWebKey>
  /**
   * The **`generateKey()`** method of the SubtleCrypto interface is used to generate a new key (for symmetric algorithms) or key pair (for public-key algorithms).
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/generateKey)
   */
  generateKey(
    algorithm: 'Ed25519' | { name: 'Ed25519' },
    extractable: boolean,
    keyUsages: ReadonlyArray<'sign' | 'verify'>
  ): Promise<CryptoKeyPair>
  generateKey(
    algorithm: RsaHashedKeyGenParams | EcKeyGenParams,
    extractable: boolean,
    keyUsages: ReadonlyArray<KeyUsage>
  ): Promise<CryptoKeyPair>
  generateKey(
    algorithm: AesKeyGenParams | HmacKeyGenParams | Pbkdf2Params,
    extractable: boolean,
    keyUsages: ReadonlyArray<KeyUsage>
  ): Promise<CryptoKey>
  generateKey(
    algorithm: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: KeyUsage[]
  ): Promise<CryptoKeyPair | CryptoKey>
  /**
   * The **`importKey()`** method of the SubtleCrypto interface imports a key: that is, it takes as input a key in an external, portable format and gives you a CryptoKey object that you can use in the Web Crypto API.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/importKey)
   */
  importKey(
    format: 'jwk',
    keyData: JsonWebKey,
    algorithm:
      | AlgorithmIdentifier
      | RsaHashedImportParams
      | EcKeyImportParams
      | HmacImportParams
      | AesKeyAlgorithm,
    extractable: boolean,
    keyUsages: ReadonlyArray<KeyUsage>
  ): Promise<CryptoKey>
  importKey(
    format: Exclude<KeyFormat, 'jwk'>,
    keyData: BufferSource,
    algorithm:
      | AlgorithmIdentifier
      | RsaHashedImportParams
      | EcKeyImportParams
      | HmacImportParams
      | AesKeyAlgorithm,
    extractable: boolean,
    keyUsages: KeyUsage[]
  ): Promise<CryptoKey>
  /**
   * The **`sign()`** method of the SubtleCrypto interface generates a digital signature.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/sign)
   */
  sign(
    algorithm: AlgorithmIdentifier | RsaPssParams | EcdsaParams,
    key: CryptoKey,
    data: BufferSource
  ): Promise<ArrayBuffer>
  /**
   * The **`unwrapKey()`** method of the SubtleCrypto interface 'unwraps' a key.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/unwrapKey)
   */
  unwrapKey(
    format: KeyFormat,
    wrappedKey: BufferSource,
    unwrappingKey: CryptoKey,
    unwrapAlgorithm:
      | AlgorithmIdentifier
      | RsaOaepParams
      | AesCtrParams
      | AesCbcParams
      | AesGcmParams,
    unwrappedKeyAlgorithm:
      | AlgorithmIdentifier
      | RsaHashedImportParams
      | EcKeyImportParams
      | HmacImportParams
      | AesKeyAlgorithm,
    extractable: boolean,
    keyUsages: KeyUsage[]
  ): Promise<CryptoKey>
  /**
   * The **`verify()`** method of the SubtleCrypto interface verifies a digital signature.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/verify)
   */
  verify(
    algorithm: AlgorithmIdentifier | RsaPssParams | EcdsaParams,
    key: CryptoKey,
    signature: BufferSource,
    data: BufferSource
  ): Promise<boolean>
  /**
   * The **`wrapKey()`** method of the SubtleCrypto interface 'wraps' a key.
   *
   * [MDN Reference](https://developer.mozilla.org/docs/Web/API/SubtleCrypto/wrapKey)
   */
  wrapKey(
    format: KeyFormat,
    key: CryptoKey,
    wrappingKey: CryptoKey,
    wrapAlgorithm:
      | AlgorithmIdentifier
      | RsaOaepParams
      | AesCtrParams
      | AesCbcParams
      | AesGcmParams
  ): Promise<ArrayBuffer>
}

type AlgorithmIdentifier = Algorithm | string

type BigInteger = Uint8Array<ArrayBuffer>

type BufferSource = ArrayBufferView<ArrayBuffer> | ArrayBuffer

type HashAlgorithmIdentifier = AlgorithmIdentifier

type NamedCurve = string

type KeyFormat = 'jwk' | 'pkcs8' | 'raw' | 'spki'

type KeyType = 'private' | 'public' | 'secret'

type KeyUsage =
  | 'decrypt'
  | 'deriveBits'
  | 'deriveKey'
  | 'encrypt'
  | 'sign'
  | 'unwrapKey'
  | 'verify'
  | 'wrapKey'
