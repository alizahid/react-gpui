// The native modules that React Native's blobs call, done by the host. Its code is in
// `vendor/react-native`, as React Native wrote it, and reaches these where its own would be.
// The one its requests call is in `networking.ts`.

import { globals, host } from '../host'
import type { BlobData } from '../vendor/react-native/Libraries/Blob/BlobTypes'

// A blob's bytes stay in the host, under a name. When nothing in JavaScript holds what this
// gives for a name any longer, the host lets the bytes go.
// ponytail: the engine cannot tell how much a blob holds, so a large one may be let go late.
// `blob.close()` lets it go at once.
const collected = new FinalizationRegistry((blobId: string) =>
  host.call('blobRelease', blobId)
)

globals.__blobCollectorProvider = (blobId: string) => {
  const held = {}

  collected.register(held, blobId)

  return held
}

export const blobs = {
  // For URL.createObjectURL, which is not here.
  getConstants: () => ({}),
  // The host's requests take blobs as they are.
  addNetworkingHandler() {
    // Nothing to add.
  },
  // A socket whose messages are wanted as blobs has them kept by the host, and a blob goes
  // over one from where the host keeps it.
  addWebSocketHandler(socketId: number) {
    host.call('socketBlobs', {
      on: true,
      socketId,
    })
  },
  removeWebSocketHandler(socketId: number) {
    host.call('socketBlobs', {
      on: false,
      socketId,
    })
  },
  sendOverSocket(blob: object, socketId: number) {
    host.call('socketSend', {
      blob,
      socketId,
    })
  },
  createFromParts(parts: object[], blobId: string) {
    host.call('blobCreate', {
      blobId,
      parts,
    })
  },
  release(blobId: string) {
    host.call('blobRelease', blobId)
  },
}

// ponytail: read at once, on the thread that draws. Read in the host's own time if a blob large
// enough to hold up a frame is ever read into JavaScript.
function read(data: object, as: 'text' | 'url') {
  return new Promise<string>((resolve, reject) => {
    const answer = host.call<{
      error?: string
      text?: string
    }>('blobRead', {
      as,
      data,
    })

    if (answer.text === undefined) {
      reject(new Error(answer.error))
    } else {
      resolve(answer.text)
    }
  })
}

export const reader = {
  readAsDataURL: (data: object) => read(data, 'url'),
  // ponytail: always read as UTF-8, whatever encoding is asked for.
  readAsText: (data: object, _encoding: string) => read(data, 'text'),
}

/** Puts a file behind a blob's name and says what it found there. */
export function fileBlob(data: BlobData, path: string) {
  return host.call<{
    size: number
    type: string
  }>('blobFile', {
    blobId: data.blobId,
    path,
  })
}
