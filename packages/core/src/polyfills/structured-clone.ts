import structuredClone from '@ungap/structured-clone'
import { globals } from '../host'

// The web refuses a function or a symbol with a `DataCloneError`, where the package throws a
// `TypeError`.
globals.structuredClone ??= (
  value: unknown,
  options?: Parameters<typeof structuredClone>[1]
) => {
  try {
    return structuredClone(value, options)
  } catch (error) {
    if (error instanceof TypeError) {
      // biome-ignore lint/style/useErrorCause: the web's `DataCloneError` carries none
      throw new DOMException(error.message, 'DataCloneError')
    }

    throw error
  }
}
