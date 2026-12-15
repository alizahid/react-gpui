// crypto.getRandomValues and crypto.randomUUID, backed by the operating system's generator.
// The rest of `crypto` is `@react-gpui/crypto`'s.

// First, for the DOMException that what is refused here is refused with.
import './abort'
import { call, globals } from '../host'

/** The most the web gives at once, which is also the most the host does. */
const QUOTA = 65_536

globals.crypto ??= {}

globals.crypto.getRandomValues ??= <T extends ArrayBufferView>(array: T): T => {
  // Refused as the web refuses them, and never filled in part: what the host left alone
  // would pass for random.
  if (
    array instanceof Float32Array ||
    array instanceof Float64Array ||
    array instanceof DataView
  ) {
    throw new DOMException(
      'crypto.getRandomValues fills arrays of integers only',
      'TypeMismatchError'
    )
  }

  if (array.byteLength > QUOTA) {
    throw new DOMException(
      `crypto.getRandomValues gives at most ${QUOTA} bytes at once, and ${array.byteLength} were asked for`,
      'QuotaExceededError'
    )
  }

  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)

  bytes.set(call<number[]>('random', bytes.length))

  return array
}

globals.crypto.randomUUID ??= () => {
  const bytes: Uint8Array = globals.crypto.getRandomValues(new Uint8Array(16))

  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
