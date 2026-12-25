// Packages the polyfills come from that have no types of their own. The classes are the ones
// `globals.d.ts` declares.

declare module 'whatwg-fetch/fetch.js' {
  export const fetch: unknown
}
