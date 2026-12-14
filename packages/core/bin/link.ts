// Gives an app a host of its own: the stock one, with the Rust of each package the app depends
// on built into it. This is what React Native's autolinking does for a library's native code.
//
// A package has a Rust half when its `package.json` says where its crate is:
// `"react-gpui": { "crate": "native" }`. That crate has a `pub fn module(&Context)` that returns
// its `react_gpui::Module`. The host is told the app's name, which names its data folder.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const NAME = /^\s*name\s*=\s*"(?<name>[^"]+)"/mu
const CHANNEL = /^\s*channel\s*=\s*"(?<channel>[^"]+)"/mu
const UNSAFE = /[^a-z0-9]+/giu
const EDGES = /^-|-$/gu

/** The nearest folder at or above `from` that has `file` in it, as cargo and Node look one up. */
function above(from: string, file: string) {
  for (let folder = from; ; folder = dirname(folder)) {
    if (existsSync(join(folder, file))) {
      return folder
    }

    if (folder === dirname(folder)) {
      return
    }
  }
}

/** Where a package the app can import is, with links followed so cargo sees one path to it. */
function find(root: string, name: string) {
  const at = join('node_modules', name, 'package.json')
  const folder = above(root, at)

  return folder && dirname(realpathSync(join(folder, at)))
}

/** Writes a file unless it already says this: cargo builds again for a file that is newer. */
function write(path: string, text: string) {
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) {
    mkdirSync(dirname(path), {
      recursive: true,
    })
    writeFileSync(path, text)
  }
}

/**
 * Writes the crate for the host of the app in `root`, into `.react-gpui` there, and says where
 * its manifest is, where cargo should build it and which Rust to build it with.
 */
export function link(root: string) {
  const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const host = find(root, '@react-gpui/host')

  if (!host) {
    throw new Error(
      'react-gpui: @react-gpui/host is not installed; add it to the app’s devDependencies'
    )
  }

  const crates = [
    {
      name: 'react-gpui',
      path: host,
    },
  ]

  // ponytail: only what the app itself depends on, as in React Native. A package with a Rust
  // half that comes in through another package is not built in until the app names it too.
  for (const name of Object.keys({
    ...app.dependencies,
    ...app.devDependencies,
  }).sort()) {
    const folder = find(root, name)
    const crate =
      folder &&
      JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))[
        'react-gpui'
      ]?.crate

    if (!crate) {
      continue
    }

    const path = join(folder, crate)
    const manifest = join(path, 'Cargo.toml')
    // ponytail: the first name in the manifest, which is the package's. A crate whose library
    // has another name than its package is not found by it in `main.rs`.
    const named =
      existsSync(manifest) &&
      NAME.exec(readFileSync(manifest, 'utf8'))?.groups?.name

    if (!named) {
      throw new Error(`react-gpui: ${name} has no crate in ${path}`)
    }

    crates.push({
      name: named,
      path,
    })
  }

  const out = join(root, '.react-gpui')
  const modules = crates
    .slice(1)
    .map(({ name }) => `${name.replaceAll('-', '_')}::module`)
  // A name cargo takes, whatever the app's is: `@acme/notes` is `app-acme-notes`.
  const slug =
    String(app.name ?? '')
      .replace(UNSAFE, '-')
      .replace(EDGES, '') || 'app'

  write(
    join(out, 'Cargo.toml'),
    `# Written by react-gpui from the app's dependencies, each time the app starts.

[package]
name = ${JSON.stringify(`app-${slug}`)}
version = "0.0.0"
edition = "2024"
publish = false

# A workspace of its own, whatever is above it.
[workspace]

[dependencies]
${crates.map(({ name, path }) => `${name} = { path = ${JSON.stringify(path)} }`).join('\n')}
`
  )
  write(
    join(out, 'src/main.rs'),
    `// Written by react-gpui from the app's dependencies, each time the app starts.

fn main() {
    react_gpui::main(${JSON.stringify(slug)}, &[${modules.join(', ')}]);
}
`
  )
  // Nothing in here is the app's to keep.
  write(join(out, '.gitignore'), '*\n')

  // Where the host crate is in a workspace, as it is in a repository that has both, this
  // crate takes its versions from that one's lock and builds into the same folder, so what is
  // built there already is not built again.
  // ponytail: the lock is taken once. Delete `.react-gpui` to take it again.
  const workspace = above(host, 'Cargo.lock')

  if (workspace && !existsSync(join(out, 'Cargo.lock'))) {
    copyFileSync(join(workspace, 'Cargo.lock'), join(out, 'Cargo.lock'))
  }

  // The host says which Rust it is built with, in a file rustup reads only from the folders
  // above where cargo runs. The app may be somewhere else, so cargo is told.
  const pinned = above(host, 'rust-toolchain.toml')

  return {
    manifest: join(out, 'Cargo.toml'),
    target: workspace && join(workspace, 'target'),
    toolchain:
      pinned &&
      CHANNEL.exec(readFileSync(join(pinned, 'rust-toolchain.toml'), 'utf8'))
        ?.groups?.channel,
  }
}
