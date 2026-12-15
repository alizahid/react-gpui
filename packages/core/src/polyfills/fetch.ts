// fetch, Headers, Request and Response are whatwg-fetch's, run as it was written, over React
// Native's XMLHttpRequest (`xhr.ts`). It is how React Native itself does fetch.
// ponytail: an answer is whole before fetch gives it, since whatwg-fetch has no `response.body`.
// An XMLHttpRequest does give text as it comes, to its `onprogress`.

// In this order: whatwg-fetch looks once, as it loads, for what it can use. Its module is named
// because a runtime that takes the package's bundled file instead may load that one first.
import './url'
import './xhr'
import 'whatwg-fetch/fetch.js'
