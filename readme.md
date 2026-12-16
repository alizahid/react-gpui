# react-gpui

A React renderer for [GPUI](https://www.gpui.rs), the UI framework behind the Zed editor. Components, state and hooks work as in any React app, and become GPUI elements in a native window, with no browser and no web view.

```bash
bun create react-gpui my-app
```

macOS on Apple silicon is the most complete. [Platform differences](https://react-gpui.vercel.app/docs/guides/platforms) lists what is missing on Windows and Linux. The API can still change between minor versions.

[Documentation](https://react-gpui.vercel.app/docs)

## Working on it

You need [Bun](https://bun.sh) and [Rust](https://rustup.rs).

```bash
bun install
cd examples/kitchen-sink
bun dev
```

`bun run check`, `bun run typecheck` and `bun run test` are what a release runs first.
