// fetch is Expo's (`vendor/expo/fetch`), which gives an answer as soon as its headers are here
// and its body as a stream. Where Expo's calls its native module the host does the request, as
// it does for XMLHttpRequest. Headers, Request and Response are whatwg-fetch's, as they are in
// Expo and in React Native.

// In this order: whatwg-fetch looks once, as it loads, for what it can use. Its module is named
// because a runtime that takes the package's bundled file instead may load that one first.
import './abort'
import './url'
import './xhr'
import './streams'
import { fetch as whole } from 'whatwg-fetch/fetch.js'
import { globals } from '../host'
import { fetch as streamed } from '../vendor/expo/fetch/fetch'

// Only where whatwg-fetch's own went, which is where there was none.
if (globals.fetch === whole) {
  globals.fetch = async (...args: Parameters<typeof streamed>) => {
    try {
      return await streamed(...args)
    } catch (error) {
      const [input, init] = args
      const signal =
        init?.signal ?? (input instanceof Request ? input.signal : undefined)

      // The web has a request that was stopped fail with what stopped it, which code looks
      // for by name. Expo's says only that the request failed.
      if (signal?.aborted) {
        throw (
          signal.reason ??
          new DOMException('The operation was aborted.', 'AbortError')
        )
      }

      // The web fails with a `TypeError` when the network does, which libraries tell apart
      // by. An error that is one already is a mistake in what was asked.
      if (error instanceof TypeError || !(error instanceof Error)) {
        throw error
      }

      throw new TypeError(error.message, { cause: error })
    }
  }
}
