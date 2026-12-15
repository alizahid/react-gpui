// EventSource, which is the `eventsource` package's: React Native and Expo have none. It
// asks with `fetch` and reads the answer as it comes, so it needs both to be here first.

import './fetch'
import { EventSource } from 'eventsource'
import { globals } from '../host'
import MessageEvent from '../vendor/react-native/src/private/webapis/html/events/MessageEvent'

// What it makes its messages of, and what a WebSocket's messages already are.
globals.MessageEvent ??= MessageEvent
globals.EventSource ??= EventSource
