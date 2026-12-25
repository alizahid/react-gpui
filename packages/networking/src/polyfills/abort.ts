// EventTarget, Event, AbortController and AbortSignal, which are React Native's, in
// `vendor/react-native`. Its XMLHttpRequest and WebSocket are event targets already.

import { globals } from '../host'
import { AbortController } from '../vendor/react-native/src/private/webapis/dom/abort-api/AbortController'
import { AbortSignal_public } from '../vendor/react-native/src/private/webapis/dom/abort-api/AbortSignal'
import Event from '../vendor/react-native/src/private/webapis/dom/events/Event'
import EventTarget from '../vendor/react-native/src/private/webapis/dom/events/EventTarget'

globals.EventTarget ??= EventTarget
globals.Event ??= Event
globals.AbortController ??= AbortController
// The one that `new` does not make, as on the web.
globals.AbortSignal ??= AbortSignal_public
