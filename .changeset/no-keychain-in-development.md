---
"@react-gpui/host-darwin-arm64": patch
"@react-gpui/storage": patch
---

`react-gpui start` no longer asks for the keychain. An app in development keeps what it stores in a file of its own, apart from the installed app's, so it starts empty once. A packaged app is as it was. The `Context` of a native module says whether the app is in development, as `dev`.
