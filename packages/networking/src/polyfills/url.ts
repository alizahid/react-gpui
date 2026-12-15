// URL and URLSearchParams are whatwg-url-minimum's: the package Expo gives its apps, made from
// jsdom's implementation of the WHATWG URL standard.

import { URL, URLSearchParams } from 'whatwg-url-minimum'
import { globals } from '../host'

globals.URL ??= URL
globals.URLSearchParams ??= URLSearchParams
