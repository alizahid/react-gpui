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

## Releasing it

A change to a package comes with a note, which says what it releases and is its changelog entry:

```bash
bun run changeset
```

The note goes in `.changeset`, to be committed with the change. [Changesets](https://changesets.dev) reads them:

- A change is a `patch`, even a feature. The packages go together by their minor version, so a `minor` starts the next one and its note has every package in it.
- A change to Rust, in the host or in another package, releases `@react-gpui/host-darwin-arm64` too, which has it built in. The release stops if no note does.

```bash
bun run release --dry-run
bun run release
```

It releases each package that has a note, with a tag and a GitHub release of its own, and says which others changed. Run it again to finish one that stopped halfway. It needs a Mac with Apple silicon, for the host built ahead, and being signed in to npm and `gh`.
