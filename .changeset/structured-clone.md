---
"@react-gpui/core": patch
---

`structuredClone` and `DOMException` are now React Native's own. A copy takes much less time to make, a `DataView` onto part of a buffer is copied right, an error keeps its `cause`, and what cannot be copied, such as a promise, is refused with a `DataCloneError`. A `DOMException` has a `code`.
