// EventTarget, Event, AbortController and AbortSignal.

import { EventTarget as Shim } from "event-target-shim";
import { globals } from "../host";

globals.EventTarget ??= Shim;
globals.Event ??= class Event {
  readonly type: string;
  readonly cancelable: boolean;
  readonly defaultPrevented = false;
  readonly timeStamp = Date.now();

  constructor(type: string, init?: { cancelable?: boolean }) {
    this.type = type;
    this.cancelable = init?.cancelable ?? false;
  }
};

class AbortSignal extends (globals.EventTarget as typeof EventTarget) {
  aborted = false;
  reason: unknown = undefined;
  onabort: ((event: Event) => void) | null = null;

  throwIfAborted() {
    if (this.aborted) {
      throw this.reason;
    }
  }
}

class AbortController {
  readonly signal = new AbortSignal();

  abort(reason: unknown = new Error("The operation was aborted")) {
    const { signal } = this;

    if (signal.aborted) {
      return;
    }

    signal.aborted = true;
    signal.reason = reason;

    const event = new Event("abort");

    signal.onabort?.(event);
    signal.dispatchEvent(event);
  }
}

globals.AbortController ??= AbortController;
globals.AbortSignal ??= AbortSignal;
