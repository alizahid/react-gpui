/// <reference path="./packages.d.ts" />

// EventTarget, Event, AbortController and AbortSignal.

// First: the package looks for the global object as `self`, which core's host module names.
import '../host'
import {
  AbortController,
  AbortSignal,
} from 'abortcontroller-polyfill/dist/abortcontroller'
import { EventTarget } from 'event-target-shim'
import { globals } from '../host'

globals.EventTarget ??= EventTarget
globals.Event ??= class Event {
  readonly type: string
  readonly cancelable: boolean
  readonly defaultPrevented = false
  readonly timeStamp = Date.now()

  constructor(
    type: string,
    init?: {
      cancelable?: boolean
    }
  ) {
    this.type = type
    this.cancelable = init?.cancelable ?? false
  }
}
// `AbortSignal.timeout` aborts with a DOMException, which core gives every app.
globals.AbortController ??= AbortController
globals.AbortSignal ??= AbortSignal
