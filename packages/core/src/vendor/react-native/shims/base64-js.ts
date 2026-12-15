// The two functions of the `base64-js` package that React Native's code uses, done by Hermes's
// own base64 in place of a loop in JavaScript.
export const toByteArray = (base64: string) => Uint8Array.fromBase64(base64)

export const fromByteArray = (bytes: Uint8Array) => bytes.toBase64()

export default {
  toByteArray,
  fromByteArray,
}
