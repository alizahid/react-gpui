// What an app with `@react-gpui/crypto` among its dependencies has without asking: react-gpui
// loads this before the app. crypto.subtle is Peculiar's: its providers are in
// `vendor/peculiar`, built on its webcrypto-core, and where they called Node the package's
// Rust half does the cryptography.

// First, for the `crypto` that `subtle` goes on, and the random bytes Peculiar's code asks it for.
import '@react-gpui/core/polyfills/crypto'
import { CryptoKey } from 'webcrypto-core'
import { SubtleCrypto } from './vendor/peculiar/webcrypto/subtle'

// biome-ignore lint/suspicious/noExplicitAny: a global is assigned by name, before it has a type
const globals = globalThis as any

globals.crypto.subtle ??= new SubtleCrypto()
globals.CryptoKey ??= CryptoKey
