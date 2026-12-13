// The default set. Import this once, at the top of the entry file:
//
//   import '@react-gpui/core/polyfills'
//
// Each one can also be imported on its own, for example '@react-gpui/core/polyfills/fetch'.
// console, timers, queueMicrotask and performance.now are always present; React needs them.

import "./base64";
import "./crypto";
import "./abort";
import "./structured-clone";
import "./url";
import "./fetch";
