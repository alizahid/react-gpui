// XMLHttpRequest and FormData, which are React Native's: the classes that have run on Hermes
// in its apps for years. They are in `vendor/react-native`, and the host stands where React
// Native's native modules do (`networking.ts`). FormData has the rest of the web's methods from
// Expo, which adds them to React Native's in the same way (`vendor/expo`).

// First, since XMLHttpRequest looks for Blob as it loads.
import './blob'
import { globals } from '../host'
import { installFormDataPatch } from '../vendor/expo/FormData'
import FormData from '../vendor/react-native/Libraries/Network/FormData'
import XMLHttpRequest from '../vendor/react-native/Libraries/Network/XMLHttpRequest'

installFormDataPatch(FormData as never)

globals.FormData = FormData
globals.XMLHttpRequest = XMLHttpRequest
