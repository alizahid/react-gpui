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
