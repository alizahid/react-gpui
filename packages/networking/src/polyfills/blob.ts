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
