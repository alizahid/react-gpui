// A package the polyfills come from that has no types of its own. Its classes are the ones
// `globals.d.ts` declares.

declare module 'abortcontroller-polyfill/dist/abortcontroller' {
  const controller: typeof AbortController
  const signal: typeof AbortSignal

  export { controller as AbortController, signal as AbortSignal }
}

declare module 'whatwg-fetch/fetch.js' {
  export const fetch: unknown
}
