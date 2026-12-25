// The web's globals that every app has from core, with nothing to import. The network, with
// URL and AbortController, is `@react-gpui/networking`, and crypto.subtle is
// `@react-gpui/crypto`: an app that depends on one has it, again with nothing to import.
// console, timers and performance.now are in `runtime.ts`, since React needs them, and
// Hermes has its own queueMicrotask, atob, btoa, TextEncoder and TextDecoder.

import './crypto'
import { globals } from '../host'
import DOMException from '../vendor/react-native/src/private/webapis/errors/DOMException'
import structuredClone from '../vendor/react-native/src/private/webapis/structuredClone/structuredClone'

// React Native's. `structuredClone` refuses the web's own objects, such as an `Event`, by a mark
// each class has from `@react-gpui/core/platform-objects`.
globals.DOMException ??= DOMException
globals.structuredClone ??= structuredClone
