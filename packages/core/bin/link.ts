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
// A package the app does not name, which is there because one it does name depends on it,
// brings its Rust and its setup all the same.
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
import { resolveSync, semver } from 'bun'
import { slugOf } from './app'

const NAME = /^\s*name\s*=\s*"(?<name>[^"]+)"/mu
const RUST = /^\s*rust-version\s*=\s*"(?<version>[^"]+)"/mu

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

/** What the `package.json` in a folder says. One with none says nothing, as a bare bundle's. */
function described(folder: string) {
  const path = join(folder, 'package.json')

  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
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
 * The packages that bring something to the app in `root`: the ones it depends on, and the
 * ones those depend on, however far in, so a library that needs one brings it with it. Each
 * comes after what it depends on itself, with where it is, what its `package.json` says under
 * `"react-gpui"`, and whether the app names it itself.
 */
// ponytail: one version of a package: the app's own, or else the first one met. A host has
// room for one crate of a name, so two versions that both have Rust need more than this.
export function linked(root: string) {
  const app = described(root)
  // The app's own packages, which are also the ones taken wherever else they are needed.
  const own = new Map(
    Object.keys({
      ...app.dependencies,
      ...app.devDependencies,
      ...app.optionalDependencies,
      ...app.peerDependencies,
    })
      .sort()
      .flatMap((name): [string, string][] => {
        const folder = find(root, name)

        return folder ? [[name, folder]] : []
      })
  )
  const met = new Set<string>()
  const found: {
    crate?: string
    direct: boolean
    folder: string
    name: string
    /** The release its Rust last changed in, which the release script writes. */
    rust?: string
    setup?: string
    types?: string
    version: string
  }[] = []
  // What the package depends on, and then the package.
  const walk = (name: string, folder: string) => {
    if (met.has(name)) {
      return
    }

    met.add(name)

    const manifest = described(folder)

    // What a package is developed with is not installed with it, so that is left out.
    for (const needed of Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    }).sort()) {
      const at = own.get(needed) ?? find(folder, needed)

      if (at) {
        walk(needed, at)
      }
    }

    if (manifest['react-gpui']) {
      found.push({
        ...manifest['react-gpui'],
        direct: own.has(name),
        folder,
        name,
        version: String(manifest.version),
      })
    }
  }

  for (const [name, folder] of own) {
    walk(name, folder)
  }

  return found
}

/**
 * What the bundle loads before the app: the `setup` of each package that has one, as the file
 * it is, since the app cannot import by name a package that only another package depends on.
 */
export const setups = (root: string) =>
  linked(root).flatMap(({ folder, name, setup }) =>
    setup ? [resolveSync(posix.join(name, setup), folder)] : []
  )

/**
 * Writes `react-gpui-env.d.ts` in the app, which tells TypeScript of the globals its packages
 * set: the `types` of each that has them. An app that never had such a package gets no file.
 * Only the packages the app names are in it: TypeScript finds no other from the app, and an
 * app that uses a package's globals itself depends on that package.
 */
export function env(root: string) {
  const path = join(root, 'react-gpui-env.d.ts')
  const types = linked(root).flatMap(({ direct, name, types: at }) =>
    direct && at ? [`/// <reference types="${posix.join(name, at)}" />\n`] : []
  )

  if (types.length > 0 || existsSync(path)) {
    write(
      path,
      `// Written by react-gpui from the app's dependencies, each time the app is bundled: the globals\n// they set. Keep it in git, and leave it as it is.\n\n${types.join('')}`
    )
  }
}

/**
 * What a host is built for on Windows, whatever chip the computer has: Hermes has an engine
 * built ahead for Intel there and none for ARM, and Windows on ARM runs what is built for Intel.
 */
export const TARGET =
  process.platform === 'win32' ? 'x86_64-pc-windows-msvc' : undefined
const ARCH = TARGET ? 'x64' : process.arch

/** Where the package is that has the host built ahead for this system, which the host's brings in. */
export function ahead(host: string) {
  return find(host, `@react-gpui/host-${process.platform}-${ARCH}`)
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
    rust?: string
    version: string
  }[]
) {
  const folder = ahead(host)

  // In the repository the host is written in, it is built from source: it may have changed.
  if (!folder || above(host, 'Cargo.lock')) {
    return
  }

  const built = JSON.parse(readFileSync(join(host, 'package.json'), 'utf8'))
  const binary = join(folder, TARGET ? 'react-gpui.exe' : 'react-gpui')

  if (
    !(
      existsSync(binary) &&
      natives.every(
        ({ name, version }) =>
          built.devDependencies?.[name] && line(version) === line(built.version)
      )
    )
  ) {
    return
  }

  // Each package is released on its own, so one can be here with newer Rust than is in the host.
  const has = described(folder).rust ?? {}
  const newer = natives.find(
    ({ name, rust }) => rust && has[name] && semver.order(rust, has[name]) > 0
  )

  if (newer) {
    console.warn(
      `react-gpui: ${newer.name} is newer than the host built ahead, so the host is built from source; run \`bun update\` to get one that has it`
    )

    return
  }

  return binary
}

/**
 * Finds the host for the app in `root`. It is the one built ahead, as `binary`, or the crate
 * for one, which this writes into `.react-gpui` there: then it says where its manifest is,
 * what cargo calls what it builds, where cargo should build it, which Rust to build it with,
 * what to build it for release by, and where the crates are that it is built from.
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
    rust?: string
    version: string
  }[] = []

  for (const { crate, folder, name, rust, version } of linked(root)) {
    if (!crate) {
      continue
    }

    natives.push({
      name,
      rust,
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

# Optimized as the app is developed too: GPUI as cargo builds it to debug takes some seven times
# as long over a frame, and a full page does not scroll smoothly.
[profile.dev.package."*"]
opt-level = 3

# A package's crate asks for \`react-gpui\` by version, and gets the host that is installed.
[patch.crates-io]
react-gpui = { path = ${JSON.stringify(host)} }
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

  return {
    // Where the Rust is that the host is built from, for what watches it as an app is developed.
    crates: crates.map(({ path }) => path),
    manifest: join(out, 'Cargo.toml'),
    name: `app-${slug}`,
    // Given to cargo, since it takes no profile from the crate of a dependency.
    profile: join(host, 'release.toml'),
    target: workspace ? join(workspace, 'target') : join(out, 'target'),
    // The Rust the host is built with. The app's folder may have another, so cargo is told.
    toolchain: RUST.exec(readFileSync(join(host, 'Cargo.toml'), 'utf8'))?.groups
      ?.version,
  }
}
