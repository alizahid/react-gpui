import type { File } from '@react-gpui/networking'
import type { FileUIPart } from 'ai'

/**
 * What `sendMessage({ files })` does on the web with a `FileList`, which there is none of
 * here: each file read as a data URL.
 */
export function toFilePart(file: File) {
  return new Promise<FileUIPart>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({
        type: 'file',
        mediaType: file.type || 'application/octet-stream',
        filename: file.name,
        url: reader.result as string,
      })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
