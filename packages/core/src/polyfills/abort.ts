/// <reference path="./packages.d.ts" />

// EventTarget, Event, DOMException, AbortController and AbortSignal.

// First: the package looks for the global object as `self`, which the host module names.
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
// `AbortSignal.timeout` aborts with one of these.
globals.DOMException ??= class DOMException extends Error {
  constructor(message = '', name = 'Error') {
    super(message)
    this.name = name
  }
}
globals.AbortController ??= AbortController
globals.AbortSignal ??= AbortSignal
