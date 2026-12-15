// What React Native's code expects to find around it. `global` is the global object, which the
// host module names so.
// biome-ignore lint/suspicious/noExplicitAny: React Native reads its own globals off it by name
declare const global: any
