// The native modules that React Native's XMLHttpRequest and WebSocket call, done by the host: a
// request or a socket goes to it as React Native describes one, and what becomes of it comes
// back as events.

import { host } from '../host'
import type { RequestBody } from '../vendor/react-native/Libraries/Network/convertRequestBody'
import convertRequestBody from '../vendor/react-native/Libraries/Network/convertRequestBody'
import type { RCTNetworkingEventDefinitions as Events } from '../vendor/react-native/Libraries/Network/RCTNetworkingEventDefinitions'

type Listener<K extends keyof Events> = (...args: Events[K]) => unknown
type Heard = (args: never) => unknown

let nextRequest = 1

/** Hears one of the host's events, until what this gives is told to stop. */
export function listen(event: string, listener: Heard) {
  return {
    remove: host.on(event, listener as (payload: unknown) => void),
  }
}

export const networking = {
  addListener<K extends keyof Events>(eventType: K, listener: Listener<K>) {
    return listen(eventType, listener as Heard)
  },
  sendRequest(
    method: string,
    _trackingName: string | undefined,
    url: string,
    headers: object,
    data: RequestBody | null | undefined,
    // `stream` is not React Native's: fetch asks for the body in pieces, each as base64.
    responseType: 'base64' | 'blob' | 'stream' | 'text',
    incrementalUpdates: boolean,
    timeout: number,
    callback: (requestId: number) => void,
    withCredentials: boolean,
    // Not React Native's either: what fetch says to do with a redirect.
    redirect?: 'error' | 'follow' | 'manual'
  ) {
    const requestId = nextRequest

    nextRequest += 1

    host.callAsync('fetch', {
      data: convertRequestBody(data),
      headers,
      incrementalUpdates,
      method,
      redirect,
      requestId,
      responseType,
      timeout,
      url,
      withCredentials,
    })
    callback(requestId)
  },
  abortRequest(requestId: number) {
    host.call('abort', requestId)
  },
  // ponytail: nothing calls this, so the host's cookies are never cleared: they go when the
  // app quits. Have the host empty its jar here if an app needs to forget them sooner.
  clearCookies(callback: (result: boolean) => void) {
    callback(false)
  },
}

/** The native module that React Native's WebSocket calls. */
export const sockets = {
  connect(
    url: string,
    protocols: string[] | null | undefined,
    options: {
      headers?: object
      unstable_devToolsRequestId?: unknown
    },
    socketId: number
  ) {
    host.callAsync('socketConnect', {
      headers: options.headers,
      protocols,
      socketId,
      url,
    })
  },
  send(text: string, socketId: number) {
    host.call('socketSend', {
      socketId,
      text,
    })
  },
  sendBinary(base64: string, socketId: number) {
    host.call('socketSend', {
      base64,
      socketId,
    })
  },
  ping(socketId: number) {
    host.call('socketSend', {
      ping: true,
      socketId,
    })
  },
  close(code: number, reason: string, socketId: number) {
    host.call('socketClose', {
      code,
      reason,
      socketId,
    })
  },
}
