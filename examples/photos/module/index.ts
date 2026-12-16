import { native } from '@react-gpui/core'

export interface Photo {
  bytes: number
  /** 0, as `width` is, for a file whose header could not be read. */
  height: number
  path: string
  width: number
}

const photos = native('photos')

/** The images at these paths: each file, and what is under each folder. */
export const list = (paths: string[]) =>
  photos.callAsync<Photo[]>('list', { paths })

/** Writes a test set into the app's data folder, once, and says where it is. */
export const generate = (count: number) =>
  photos.callAsync<string>('generate', { count })

/** The memory the app holds, in megabytes. */
export const footprint = () => photos.call<number>('footprint')
