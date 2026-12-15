// TextDecoderStream and TextEncoderStream, which are Expo's (`vendor/expo`): a stream of bytes
// is piped through the first to read it as text.

// First: Expo's classes are made of TransformStream as they load.
import './streams'
import { globals } from '../host'
import {
  TextDecoderStream,
  TextEncoderStream,
} from '../vendor/expo/TextDecoderStream'

globals.TextDecoderStream ??= TextDecoderStream
globals.TextEncoderStream ??= TextEncoderStream
