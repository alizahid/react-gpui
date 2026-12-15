// WebSocket, which is React Native's, in `vendor/react-native`. The host opens the connection
// and stands where React Native's native module does (`networking.ts`).

// First, so that a message asked for as a blob is one of the Blob the app has.
import './blob'
import { globals } from '../host'
import WebSocket from '../vendor/react-native/Libraries/WebSocket/WebSocket'

globals.WebSocket = WebSocket
