// The web's globals that every app has from core, with nothing to import. The network, with
// URL and AbortController, is `@react-gpui/networking`, and crypto.subtle is
// `@react-gpui/crypto`: an app that depends on one has it, again with nothing to import.
// console, timers and performance.now are in `runtime.ts`, since React needs them, and
// Hermes has its own queueMicrotask, atob, btoa, TextEncoder and TextDecoder.

import './crypto'
import './structured-clone'
import { globals } from '../host'

// What the web refuses things with: `crypto.getRandomValues` here, and `AbortSignal.timeout`
// in `@react-gpui/networking`.
globals.DOMException ??= class DOMException extends Error {
  constructor(message = '', name = 'Error') {
    super(message)
    this.name = name
  }
}
