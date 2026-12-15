// The default set. Import this once, at the top of the entry file:
//
//   import '@react-gpui/core/polyfills'
//
// Each one can also be imported on its own, for example '@react-gpui/core/polyfills/url'.
// fetch, WebSocket and the rest of the network are `@react-gpui/networking`, and crypto.subtle
// is `@react-gpui/crypto`: an app that depends on one has it, with nothing to import.
// console, timers and performance.now are always present; React needs them. So are Hermes's
// own queueMicrotask, atob, btoa, TextEncoder and TextDecoder.

import './crypto'
import './abort'
import './structured-clone'
import './url'
