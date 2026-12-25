---
"@react-gpui/networking": patch
"@react-gpui/host-darwin-arm64": patch
---

Requests and images now go through the HTTP proxy that is set in the network settings of macOS or Windows, and not only one from `HTTP_PROXY` or `HTTPS_PROXY`. The hosts those settings leave out are reached without it, and so is everything on the computer itself, such as `localhost`.
