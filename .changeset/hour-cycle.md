---
"@react-gpui/core": patch
"@react-gpui/host-darwin-arm64": patch
---

`Intl.DateTimeFormat().resolvedOptions()` now has `hourCycle`: `h12` where the device writes a time with AM or PM, and `h23` where it counts the hours to 24. What the user chose in the system's settings goes over what is usual for their language.
