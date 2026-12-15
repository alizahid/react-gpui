// Packages the polyfills come from that have no types of their own. The classes are the ones
// `globals.d.ts` declares.

declare module 'whatwg-fetch/fetch.js' {
  export const fetch: unknown
}

declare module 'abortcontroller-polyfill/dist/abortcontroller' {
  const controller: typeof AbortController
  const signal: typeof AbortSignal

  export { controller as AbortController, signal as AbortSignal }
}
