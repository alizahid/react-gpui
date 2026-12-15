import type ReactNativeBlob from './vendor/react-native/Libraries/Blob/Blob'
import type { BlobOptions } from './vendor/react-native/Libraries/Blob/BlobTypes'
import ReactNativeFile from './vendor/react-native/Libraries/Blob/File'

/**
 * The web's `File`, made of parts, which is React Native's with one thing more: its name is
 * its own, and can be set. Expo's `FormData` names what is appended by setting it, and keeps
 * the name of a file only where it finds one so.
 */
export class WebFile extends ReactNativeFile {
  constructor(
    parts: (ReactNativeBlob | string)[],
    name: string,
    options?: BlobOptions
  ) {
    super(parts, name, options)

    Object.defineProperty(this, 'name', {
      configurable: true,
      enumerable: true,
      value: name,
      writable: true,
    })
  }
}
