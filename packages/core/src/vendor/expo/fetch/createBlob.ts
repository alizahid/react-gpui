// Not Expo's, which looks for React Native's files by their paths in its package. They are
// here, in `vendor/react-native`.

import BlobManager from '../../react-native/Libraries/Blob/BlobManager'
import { ExpoFetchModule } from './ExpoFetchModule'

/** Blob here is always React Native's, which cannot be made of bytes in JavaScript. */
export const isReactNativeBlobGlobal = () => true

/** So the bytes are kept by the host, and the blob is of them there. */
export async function createReactNativeBlobAsync(
  buffer: ArrayBuffer,
  type: string
): Promise<Blob> {
  return BlobManager.createFromOptions({
    blobId: await ExpoFetchModule.unstable_createBlobData(
      new Uint8Array(buffer)
    ),
    lastModified: Date.now(),
    offset: 0,
    size: buffer.byteLength,
    type,
  })
}
