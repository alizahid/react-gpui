// Hermes is built without `Intl`, so FormatJS's is put there, before anything that uses it: this
// is the app's first import. Each polyfill has the data of no language until it is imported.
// The order is theirs: each uses the ones above it.
import '@formatjs/intl-getcanonicallocales/polyfill-force.js'
import '@formatjs/intl-locale/polyfill-force.js'

import '@formatjs/intl-pluralrules/polyfill-force.js'
import '@formatjs/intl-pluralrules/locale-data/ar.js'
import '@formatjs/intl-pluralrules/locale-data/de.js'
import '@formatjs/intl-pluralrules/locale-data/en.js'
import '@formatjs/intl-pluralrules/locale-data/ja.js'

import '@formatjs/intl-numberformat/polyfill-force.js'
import '@formatjs/intl-numberformat/locale-data/ar.js'
import '@formatjs/intl-numberformat/locale-data/de.js'
import '@formatjs/intl-numberformat/locale-data/en.js'
import '@formatjs/intl-numberformat/locale-data/ja.js'

import '@formatjs/intl-datetimeformat/polyfill-force.js'
// Every zone, all of its history. `add-golden-tz.js` is smaller.
import '@formatjs/intl-datetimeformat/add-all-tz.js'
import '@formatjs/intl-datetimeformat/locale-data/ar.js'
import '@formatjs/intl-datetimeformat/locale-data/de.js'
import '@formatjs/intl-datetimeformat/locale-data/en.js'
import '@formatjs/intl-datetimeformat/locale-data/ja.js'

import '@formatjs/intl-relativetimeformat/polyfill-force.js'
import '@formatjs/intl-relativetimeformat/locale-data/ar.js'
import '@formatjs/intl-relativetimeformat/locale-data/de.js'
import '@formatjs/intl-relativetimeformat/locale-data/en.js'
import '@formatjs/intl-relativetimeformat/locale-data/ja.js'

import '@formatjs/intl-listformat/polyfill-force.js'
import '@formatjs/intl-listformat/locale-data/ar.js'
import '@formatjs/intl-listformat/locale-data/de.js'
import '@formatjs/intl-listformat/locale-data/en.js'
import '@formatjs/intl-listformat/locale-data/ja.js'

import '@formatjs/intl-displaynames/polyfill-force.js'
import '@formatjs/intl-displaynames/locale-data/ar.js'
import '@formatjs/intl-displaynames/locale-data/de.js'
import '@formatjs/intl-displaynames/locale-data/en.js'
import '@formatjs/intl-displaynames/locale-data/ja.js'

import '@formatjs/intl-durationformat/polyfill-force.js'
import '@formatjs/intl-segmenter/polyfill-force.js'
