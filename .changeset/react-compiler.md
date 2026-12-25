---
"@react-gpui/core": patch
---

Apps are now built with the [React Compiler](https://react.dev/learn/react-compiler), so a component renders again only what has changed, without `memo` or `useMemo`. An array or an object changed in place no longer shows the change: make a new one instead. Start a component with `'use no memo'` to keep the compiler out of it. It needs Bun 1.4 or later.
