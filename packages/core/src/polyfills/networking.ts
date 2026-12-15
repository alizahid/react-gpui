// The native module that React Native's XMLHttpRequest calls, done by the host: a request goes
// to it as React Native describes one, and what becomes of it comes back as events.

import { call, on } from '../host'
import type { RequestBody } from '../vendor/react-native/Libraries/Network/convertRequestBody'
import convertRequestBody from '../vendor/react-native/Libraries/Network/convertRequestBody'
import type { RCTNetworkingEventDefinitions as Events } from '../vendor/react-native/Libraries/Network/RCTNetworkingEventDefinitions'

type Listener<K extends keyof Events> = (...args: Events[K]) => unknown

const listeners = new Map<keyof Events, Set<Listener<keyof Events>>>()
let nextRequest = 1

on('network', ([event, args]: [keyof Events, Events[keyof Events][0]]) => {
  // fetch says only that a request failed. This is why.
  if (event === 'didCompleteNetworkResponse' && args[1]) {
    console.warn(`A request failed: ${args[1]}`)
  }

  // A copy, since a request that is over stops listening as it hears so.
  for (const listener of [...(listeners.get(event) ?? [])]) {
    ;(listener as (args: unknown) => unknown)(args)
  }
})

export const networking = {
  addListener<K extends keyof Events>(eventType: K, listener: Listener<K>) {
    const heard = listeners.get(eventType) ?? new Set()

    listeners.set(eventType, heard)
    heard.add(listener as Listener<keyof Events>)

    return {
      remove() {
        heard.delete(listener as Listener<keyof Events>)
      },
    }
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
