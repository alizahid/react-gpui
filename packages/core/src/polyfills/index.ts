// The default set. Import this once, at the top of the entry file:
//
//   import '@react-gpui/core/polyfills'
//
// Each one can also be imported on its own, for example '@react-gpui/core/polyfills/fetch'.
// console, timers and performance.now are always present; React needs them. So are Hermes's
// own queueMicrotask, atob, btoa, TextEncoder and TextDecoder.

import './crypto'
import './abort'
import './structured-clone'
import './url'
import './streams'
import './encoding-streams'
import './fetch'
import './web-socket'
