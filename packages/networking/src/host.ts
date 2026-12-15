// Not from the package's own entry, which is the app's to load: this is only the way to the host.
import { native } from '@react-gpui/core/host'

/** `globalThis`, for installing globals onto it by name. Their types are in `globals.d.ts`. */
// biome-ignore lint/suspicious/noExplicitAny: a global is assigned by name, before it has a type
export const globals = globalThis as any

/** The package's Rust half, which stands where React Native's and Expo's native modules do. */
export const host = native('networking')
