// Blob, File and FileReader, which are React Native's (`vendor/react-native`). A blob's bytes
// are held by the host (`native.ts`), and come into JavaScript only when they are read.

import { globals } from '../host'
import Blob from '../vendor/react-native/Libraries/Blob/Blob'
import FileReader from '../vendor/react-native/Libraries/Blob/FileReader'
import { WebFile } from '../web-file'

// Never left to another's: each of these works only with the others here.
globals.Blob = Blob
globals.File = WebFile
globals.FileReader = FileReader

// React Native's blob has no `text()` or `arrayBuffer()` of its own.
const read = <T>(blob: Blob, as: 'readAsText' | 'readAsArrayBuffer') =>
  new Promise<T>((resolve, reject) => {
    const reader = new FileReader()

    reader.onload = () => resolve(reader.result as T)
    reader.onerror = () => reject(reader.error)
    reader[as](blob)
  })

Object.assign(Blob.prototype, {
  arrayBuffer(this: Blob) {
    return read<ArrayBuffer>(this, 'readAsArrayBuffer')
  },
  text(this: Blob) {
    return read<string>(this, 'readAsText')
  },
})
