---
"@react-gpui/core": patch
---

TypeScript refuses HTML's `aria-*` names that do nothing here, such as `aria-labelledby`, `aria-live` and `aria-pressed`. It refused only `aria-checked` and the `aria-value` ones.
