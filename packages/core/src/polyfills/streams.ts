// ReadableStream, WritableStream, TransformStream and the two queuing strategies, which are
// web-streams-polyfill's: Hermes has none of them.

import {
  ByteLengthQueuingStrategy,
  CountQueuingStrategy,
  ReadableStream,
  TransformStream,
  WritableStream,
} from 'web-streams-polyfill'
import { globals } from '../host'

globals.ReadableStream ??= ReadableStream
globals.WritableStream ??= WritableStream
globals.TransformStream ??= TransformStream
globals.ByteLengthQueuingStrategy ??= ByteLengthQueuingStrategy
globals.CountQueuingStrategy ??= CountQueuingStrategy
