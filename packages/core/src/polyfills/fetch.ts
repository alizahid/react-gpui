// fetch, Headers, Request and Response are whatwg-fetch's, run as it was written. What it
// expects of a browser is supplied here: XMLHttpRequest, Blob, FileReader and FormData, each a
// thin shell over the host, which makes the request.
// ponytail: an answer is whole before JavaScript has any of it, since whatwg-fetch has no
// `response.body`. The host's client can stream; a streamed answer needs ReadableStream and a
// fetch that hands one over.

// In this order: whatwg-fetch looks once, as it loads, for what it can use. Its module is named
// because a runtime that takes the package's bundled file instead may load that one first.
import './url'
import './blob'
import './form-data'
import './xhr'
import 'whatwg-fetch/fetch.js'
