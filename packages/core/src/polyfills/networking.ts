// The native modules that React Native's XMLHttpRequest and WebSocket call, done by the host: a
// request or a socket goes to it as React Native describes one, and what becomes of it comes
// back as events.

import { call, on } from '../host'
import type { RequestBody } from '../vendor/react-native/Libraries/Network/convertRequestBody'
import convertRequestBody from '../vendor/react-native/Libraries/Network/convertRequestBody'
import type { RCTNetworkingEventDefinitions as Events } from '../vendor/react-native/Libraries/Network/RCTNetworkingEventDefinitions'

type Listener<K extends keyof Events> = (...args: Events[K]) => unknown
type Heard = (args: never) => unknown

const listeners = new Map<string, Set<Heard>>()
let nextRequest = 1

on('network', ([event, args]: [string, never]) => {
  // fetch says only that a request failed. This is why.
  if (event === 'didCompleteNetworkResponse' && args[1]) {
    console.warn(`A request failed: ${args[1]}`)
  }

  // A copy, since a request that is over stops listening as it hears so.
  for (const listener of [...(listeners.get(event) ?? [])]) {
    listener(args)
  }
})

/** Hears one of the host's events, until what this gives is told to stop. */
export function listen(event: string, listener: Heard) {
  const heard = listeners.get(event) ?? new Set()

  listeners.set(event, heard)
  heard.add(listener)

  return {
    remove() {
      heard.delete(listener)
    },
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
    responseType: 'base64' | 'blob' | 'text',
    incrementalUpdates: boolean,
    timeout: number,
    callback: (requestId: number) => void,
    _withCredentials: boolean
  ) {
    const requestId = nextRequest

    nextRequest += 1

    call('fetch', {
      data: convertRequestBody(data),
      headers,
      incrementalUpdates,
      method,
      requestId,
      responseType,
      timeout,
      url,
    })
    callback(requestId)
  },
  abortRequest(requestId: number) {
    call('abort', requestId)
  },
  // ponytail: the host keeps no cookies, so there are none to clear. Turn on reqwest's cookie
  // store if a server that signs in with a cookie has to be spoken to.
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
    call('socketConnect', {
      headers: options.headers,
      protocols,
      socketId,
      url,
    })
  },
  send(text: string, socketId: number) {
    call('socketSend', {
      socketId,
      text,
    })
  },
  sendBinary(base64: string, socketId: number) {
    call('socketSend', {
      base64,
      socketId,
    })
  },
  ping(socketId: number) {
    call('socketSend', {
      ping: true,
      socketId,
    })
  },
  close(code: number, reason: string, socketId: number) {
    call('socketClose', {
      code,
      reason,
      socketId,
    })
  },
}
