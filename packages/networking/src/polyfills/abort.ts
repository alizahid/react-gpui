/// <reference path="./packages.d.ts" />

// EventTarget and Event, which are React Native's, in `vendor/react-native`, and what its
// XMLHttpRequest and WebSocket already are. AbortController and AbortSignal are the
// `abortcontroller-polyfill` package's, as in React Native.

// First: the package looks for the global object as `self`, which core's host module names.
import '../host'
import {
  AbortController,
  AbortSignal,
} from 'abortcontroller-polyfill/dist/abortcontroller'
import { globals } from '../host'
import Event from '../vendor/react-native/src/private/webapis/dom/events/Event'
import EventTarget from '../vendor/react-native/src/private/webapis/dom/events/EventTarget'

globals.EventTarget ??= EventTarget
globals.Event ??= Event
// `AbortSignal.timeout` aborts with a DOMException, which core gives every app.
globals.AbortController ??= AbortController
globals.AbortSignal ??= AbortSignal

// The package calls its listeners with an event that has no `target`, and libraries read the
// reason from there: Redux Toolkit's timeout does nothing without it.
const signals = AbortSignal.prototype as unknown as {
  dispatchEvent: (event: object) => boolean
}
const { dispatchEvent } = signals

signals.dispatchEvent = function (event) {
  for (const name of ['target', 'currentTarget']) {
    Object.defineProperty(event, name, { configurable: true, value: this })
  }

  return dispatchEvent.call(this, event)
}
