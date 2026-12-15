// Gives an app what the packages it depends on bring, with nothing for the app to write. This
// is what React Native's autolinking does for a library.
//
// A package says what it brings in its `package.json`, under `"react-gpui"`:
//
// - `crate`: the folder its Rust half is in, such as `native`. That crate has a
//   `pub fn module(&Context)` that returns its `react_gpui::Module`, and it is built into the
//   app's host: the stock one, told the app's name, which names its data folder.
// - `setup`: what to load before the app, as the package exports it, such as `./setup`. It is
//   where a package sets globals.
// - `types`: the types of those globals, as the package exports them, such as `./globals`.
//   The app's `react-gpui-env.d.ts` tells TypeScript of them.
//
// Where a host built ahead for this system has all of that Rust in it already, the app takes
// that one, and needs no Rust to be installed. `@react-gpui/host` brings it in.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { slugOf } from './app'

const NAME = /^\s*name\s*=\s*"(?<name>[^"]+)"/mu
const CHANNEL = /^\s*channel\s*=\s*"(?<channel>[^"]+)"/mu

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
 * The packages the app in `root` depends on that bring something, in the order of their names,
 * each with where it is and what its `package.json` says under `"react-gpui"`.
 */
// ponytail: only what the app itself depends on, as in React Native. A package that comes in
// through another package brings nothing until the app names it too.
export function linked(root: string) {
  const described = join(root, 'package.json')
  // A folder with a bundle to make and no `package.json` depends on nothing.
  const app = existsSync(described)
    ? JSON.parse(readFileSync(described, 'utf8'))
    : {}

  return Object.keys({
    ...app.dependencies,
    ...app.devDependencies,
  })
    .sort()
    .flatMap((name) => {
      const folder = find(root, name)
      const manifest =
        folder && JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
      const brings: {
        crate?: string
        setup?: string
        types?: string
      } = manifest?.['react-gpui']

      return folder && brings
        ? [
            {
              ...brings,
              folder,
              name,
              version: String(manifest.version),
            },
          ]
        : []
    })
}

/** What the bundle loads before the app: the `setup` of each package that has one. */
export const setups = (root: string) =>
  linked(root).flatMap(({ name, setup }) =>
    setup ? [posix.join(name, setup)] : []
  )

/**
 * Writes `react-gpui-env.d.ts` in the app, which tells TypeScript of the globals its packages
 * set: the `types` of each that has them. An app that never had such a package gets no file.
 */
export function env(root: string) {
  const path = join(root, 'react-gpui-env.d.ts')
  const types = linked(root).flatMap(({ name, types: at }) =>
    at ? [`/// <reference types="${posix.join(name, at)}" />\n`] : []
  )

  if (types.length > 0 || existsSync(path)) {
    write(
      path,
      `// Written by react-gpui from the app's dependencies, each time the app is bundled: the globals\n// they set. Keep it in git, and leave it as it is.\n\n${types.join('')}`
    )
  }
}

/** Where the package is that has the host built ahead for this system, which the host's brings in. */
export function ahead(host: string) {
  return find(host, `@react-gpui/host-${process.platform}-${process.arch}`)
}

/** The line of releases a version is in, whose packages go together: `0.1` for `0.1.4`. */
const line = (version: unknown) =>
  String(version).split('.').slice(0, 2).join('.')

/**
 * The host built ahead for this system, if it has the Rust of each of these packages in it:
 * the ones it is built with are the `devDependencies` of the host's package, and a package
 * goes with a host of its own line of releases, whichever release in it each is.
 */
function prebuilt(
  host: string,
  natives: {
    name: string
    version: string
  }[]
) {
  const folder = ahead(host)

  // In the repository the host is written in, it is built from source: it may have changed.
  if (!folder || above(host, 'Cargo.lock')) {
    return
  }

  const built = JSON.parse(readFileSync(join(host, 'package.json'), 'utf8'))
  const binary = join(folder, 'react-gpui')

  return existsSync(binary) &&
    natives.every(
      ({ name, version }) =>
        built.devDependencies?.[name] && line(version) === line(built.version)
    )
    ? binary
    : undefined
}

/**
 * Finds the host for the app in `root`. It is the one built ahead, as `binary`, or the crate
 * for one, which this writes into `.react-gpui` there: then it says where its manifest is,
 * what cargo calls what it builds, where cargo should build it and which Rust to build it with.
 */
export function link(root: string) {
  const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // The host's own package is the one a host is built ahead from, with what it depends on.
  const host =
    app.name === '@react-gpui/host' ? root : find(root, '@react-gpui/host')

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
  const natives: {
    name: string
    version: string
  }[] = []

  for (const { crate, folder, name, version } of linked(root)) {
    if (!crate) {
      continue
    }

    natives.push({
      name,
      version,
    })

    const path = join(folder, crate)
    const cargo = join(path, 'Cargo.toml')
    // ponytail: the first name in the manifest, which is the package's. A crate whose library
    // has another name than its package is not found by it in `main.rs`.
    const named =
      existsSync(cargo) && NAME.exec(readFileSync(cargo, 'utf8'))?.groups?.name

    if (!named) {
      throw new Error(`react-gpui: ${name} has no crate in ${path}`)
    }

    crates.push({
      name: named,
      path,
    })
  }

  const binary = prebuilt(host, natives)

  if (binary) {
    return {
      binary,
    }
  }

  const out = join(root, '.react-gpui')
  const modules = crates
    .slice(1)
    .map(({ name }) => `${name.replaceAll('-', '_')}::module`)
  // A name cargo takes, whatever the app's is: `@acme/notes` is `app-acme-notes`.
  const slug = slugOf(app.name)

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
    name: `app-${slug}`,
    target: workspace ? join(workspace, 'target') : join(out, 'target'),
    toolchain:
      pinned &&
      CHANNEL.exec(readFileSync(join(pinned, 'rust-toolchain.toml'), 'utf8'))
        ?.groups?.channel,
  }
}
