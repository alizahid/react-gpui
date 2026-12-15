// Not React Native's: its place, which the host takes. See polyfills/networking.ts.
import { listen } from '../../../../polyfills/networking'

export default class NativeEventEmitter<Told extends Record<string, unknown[]>> {
  // React Native gives its emitter a native module, which this one has no use for.
  constructor(_module?: unknown) {}

  addListener<K extends keyof Told & string>(
    eventType: K,
    listener: (...args: Told[K]) => unknown
  ) {
    return listen(eventType, listener as never)
  }
}
