---
"@react-gpui/core": patch
---

A promise that is rejected and that nobody catches is now told of in the terminal, as an error is. So is what an `async` handler throws after an `await`.
