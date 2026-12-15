// What an app with `@react-gpui/networking` among its dependencies has without asking:
// react-gpui loads this before the app. Each file says where what it sets is from.

import './polyfills/streams'
import './polyfills/encoding-streams'
import './polyfills/fetch'
import './polyfills/web-socket'
