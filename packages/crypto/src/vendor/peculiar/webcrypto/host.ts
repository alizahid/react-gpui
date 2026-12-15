// Not Peculiar's: where its code called Node's `crypto`, it asks the host, which does the
// cryptography in Rust and off the thread that draws.

import * as core from 'webcrypto-core'
// Not from the package's own entry, which is the app's to load: this is only the way to the host.
import { native } from '@react-gpui/core/host'

type Sent = Record<string, unknown>
type Answer = boolean | string | Record<string, string>

const bytes = (value: ArrayBuffer | ArrayBufferView) =>
  value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)

/**
 * Has the host do `op`. Bytes among `params` cross as base64, and so do the bytes it
 * answers with, which come back as a `Uint8Array`: alone, or each under its name. What the
 * host refuses rejects as an `OperationError`, as the standard has a failed operation do.
 */
export async function host<T = Uint8Array>(op: string, params: Sent): Promise<T> {
  const sent: Sent = { op }

  for (const [name, value] of Object.entries(params)) {
    sent[name] =
      value instanceof ArrayBuffer || ArrayBuffer.isView(value)
        ? bytes(value).toBase64()
        : value
  }

  let answer: Answer

  try {
    answer = await native('crypto').callAsync<Answer>(op, sent)
  } catch (error) {
    // Named as the web names it, which webcrypto-core's own errors are not.
    throw Object.assign(new core.OperationError((error as Error).message), {
      name: 'OperationError',
    })
  }

  if (typeof answer === 'string') {
    return Uint8Array.fromBase64(answer) as T
  }

  if (typeof answer === 'object') {
    return Object.fromEntries(
      Object.entries(answer).map(([name, value]) => [
        name,
        Uint8Array.fromBase64(value),
      ])
    ) as T
  }

  return answer as T
}

/** Random bytes, where Node's `randomBytes` was. */
export const random = (length: number) =>
  crypto.getRandomValues(new Uint8Array(length))
