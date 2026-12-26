#!/usr/bin/env bun
// `react-gpui build [dir]` bundles an app for the host, into `dist`.
// `react-gpui start [dir] [--platform macos|windows|linux]` bundles it, gets its host, opens
// it, and reloads it whenever a file in it changes. Where the host is built here, it is built
// again and the app started again whenever its Rust changes, which a reload cannot show.
// `react-gpui package [dir] [--notarize]` bundles it and makes the app its users open, in
// `build`, signed with the Developer ID in the keychain. With `--notarize` Apple notarizes it,
// and a zip and a disk image of it are made to hand out.
// `react-gpui host [dir]` is for the host's own package: it builds the host that is published
// for this system, with the Rust of the packages that one depends on in it. It stops where a
// crate in it has no licence text: `licenses.txt` goes with every host, and into every app.
//
// The host is the one built ahead for this system, or the app's own where its packages have
// Rust that one lacks: `link.ts` finds the one and writes the other. What `app.json` says
// goes into `dist` beside the bundle, where the host reads the app's name.
//
// The entry is `index` in the app's `src` directory, or in its root. The host looks up relative
// paths, such as an image's, beside the bundle. An imported file is copied there and the import
// is the path to it, and so is an `assets` directory beside the entry, for the fonts in it and
// for what is named by path, as in `<Image src="assets/logo.png">`.

import {
  copyFileSync,
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build, spawn, spawnSync, which } from 'bun'
import { transform } from 'esbuild'
import { config, pack, publicEnv, signer } from './app'
import { licenses } from './licenses'
import { ahead, env, link, setups, TARGET } from './link'

const platforms = {
  macos: 'darwin',
  windows: 'win32',
  linux: 'linux',
}
// Not worth a rebuild: what is built, dependencies, and dot files such as `.turbo`.
const IGNORED = /^(?:build|dist|node_modules)(?:[\\/]|$)|(?:^|[\\/])\./u

// What a host is built from, and where what is built or installed is, which is not.
const RUST = /\.rs$|(?:^|[\\/])Cargo\.(?:toml|lock)$/u
const BUILT = /(?:^|[\\/])(?:target|node_modules)[\\/]/u

function usage(): never {
  console.error(
    'usage: react-gpui build [dir]\n       react-gpui start [dir] [--platform macos|windows|linux]\n       react-gpui package [dir] [--notarize]\n       react-gpui host [dir]'
  )
  process.exit(2)
}

const { values, positionals } = (() => {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      options: {
        notarize: {
          type: 'boolean',
        },
        platform: {
          type: 'string',
        },
      },
      allowPositionals: true,
    })
  } catch {
    return usage()
  }
})()
const [command, directory = '.'] = positionals

if (!['build', 'start', 'package', 'host'].includes(command ?? '')) {
  usage()
}

const root = resolve(directory)

// The host built ahead: built here, in the host's own package, with the Rust of what that
// depends on, and put in the package that is published for this system.
if (command === 'host') {
  const folder = ahead(root)

  if (!folder) {
    console.error(
      `react-gpui: ${root} has no package for a host built for ${process.platform} on ${process.arch}`
    )
    process.exit(1)
  }

  const built = join(folder, TARGET ? 'react-gpui.exe' : 'react-gpui')
  const { binary, text } = release()

  copyFileSync(binary, built)
  writeFileSync(join(folder, 'licenses.txt'), text)
  console.log(`react-gpui: built the host ${built}`)
  process.exit(0)
}

const entry = ['src', '.']
  .flatMap((folder) =>
    ['tsx', 'ts', 'jsx', 'js'].map((extension) =>
      join(root, folder, `index.${extension}`)
    )
  )
  .find((path) => existsSync(path))

if (!entry) {
  console.error(`react-gpui: no index file in ${join(root, 'src')} or ${root}`)
  process.exit(1)
}

const source = dirname(entry)
const out = join(root, 'dist')

/** Stops with what went wrong, said as this tool says things, in place of a stack. */
function attempt<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}

const app = attempt(() => config(root))
const variables = attempt(() => publicEnv(root))

/** Every file that has gone into the bundle, for `start` to watch those outside the app. */
const bundled = new Set<string>()

/** Bundles the app into `dist`. A failed build is reported and leaves no bundle behind. */
async function bundle(mode: 'production' | 'development') {
  // Start clean, so an asset deleted from the app is not left behind in the bundle.
  rmSync(out, {
    recursive: true,
    force: true,
  })

  // The bundle starts from a file that exists only here. It loads @react-gpui/core first, whatever
  // order the app imports things in: the globals it sets up must be there before React runs.
  // Then what each package the app depends on has to load before the app, and then the app.
  const start = join(root, 'react-gpui-entry.ts')
  const imports = ['@react-gpui/core', ...attempt(() => setups(root)), entry]

  attempt(() => env(root))

  const result = await build({
    entrypoints: [start],
    files: {
      [start]: imports
        .map((from) => `import ${JSON.stringify(from)};\n`)
        .join(''),
    },
    outdir: out,
    naming: 'index.js',
    format: 'iife',
    target: 'browser',
    // A component of the app's then draws again only what has changed, with no `memo` to write.
    // Packages in `node_modules` are left as they are, and so is what it can see breaks React's
    // rules.
    reactCompiler: true,
    metafile: true,
    define: {
      ...attempt(() => variables(mode)),
      'process.env.NODE_ENV': JSON.stringify(mode),
    },
    throw: false,
  })

  if (!result.success) {
    // Each as it is, and not as text, which would leave out the file and the line.
    for (const log of result.logs) {
      console.error(log)
    }

    return false
  }

  for (const file of Object.keys(result.metafile?.inputs ?? {})) {
    bundled.add(resolve(file))
  }

  // Hermes cannot compile an `async function*`, which Bun leaves as it is, and one anywhere in
  // the bundle keeps the whole app from starting. esbuild writes each as a plain generator.
  const [output] = result.outputs
  const lowered = await transform(await output.text(), {
    charset: 'utf8',
    supported: {
      'async-generator': false,
    },
  })

  writeFileSync(output.path, lowered.code)

  if (existsSync(join(source, 'assets'))) {
    cpSync(join(source, 'assets'), join(out, 'assets'), {
      recursive: true,
    })
  }

  // Without the icons: where they are on this computer is nothing to whoever has the app.
  writeFileSync(
    join(out, 'app.json'),
    `${JSON.stringify(app, (key, value) => (key === 'icon' ? undefined : value), 2)}\n`
  )

  return true
}

/** What cargo is run with, for the host `link` wrote a crate for. */
function cargo(
  verb: string,
  crate: {
    manifest: string
    target: string
    toolchain?: string
  }
) {
  if (!which('cargo')) {
    console.error(
      'react-gpui: the host of this app is built from source, which needs Rust; see https://react-gpui.dev/docs/installation'
    )
    process.exit(1)
  }

  return {
    command: [
      'cargo',
      verb,
      '--manifest-path',
      crate.manifest,
      // Unless the folder to build into is set already, by the environment.
      ...(process.env.CARGO_TARGET_DIR ? [] : ['--target-dir', crate.target]),
      ...(TARGET ? ['--target', TARGET] : []),
    ],
    env: {
      // The cryptography that TLS is built on has assembly in it, which on Windows it builds
      // with NASM unless it is told to use what it has built ahead.
      ...(TARGET && {
        AWS_LC_SYS_PREBUILT_NASM: '1',
      }),
      ...(crate.toolchain && {
        RUSTUP_TOOLCHAIN: crate.toolchain,
      }),
      ...process.env,
    },
  }
}

/** Where cargo puts the host it builds from the crate `link` wrote. */
// A function declaration, as `release` is: `host` calls it from above.
function binaryOf(
  crate: {
    name: string
    target: string
  },
  profile: 'debug' | 'release'
) {
  return join(
    process.env.CARGO_TARGET_DIR ?? crate.target,
    // Cargo builds for a target it is given by name in a folder of that name.
    TARGET ?? '',
    profile,
    process.platform === 'win32' ? `${crate.name}.exe` : crate.name
  )
}

/**
 * The app's host as its users get it, the one built ahead or its own built for release, and
 * the text of the licences of what is in it.
 */
function release() {
  const linked = attempt(() => link(root))

  if ('binary' in linked) {
    const { binary } = linked

    return {
      binary,
      text: attempt(() =>
        readFileSync(join(dirname(binary), 'licenses.txt'), 'utf8')
      ),
    }
  }

  const made = cargo('build', linked)
  // Before the build, which takes minutes, so that what is missing is said at once.
  const told = spawnSync(
    [
      'cargo',
      'metadata',
      '--format-version',
      '1',
      '--manifest-path',
      linked.manifest,
      '--filter-platform',
      TARGET ?? 'host-tuple',
    ],
    {
      cwd: root,
      env: made.env,
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  )

  if (told.exitCode !== 0) {
    process.exit(1)
  }

  const { missing, text } = licenses(JSON.parse(told.stdout.toString()))

  if (missing.length > 0) {
    console.error(
      `react-gpui: there is no licence text in ${missing.join(', ')}`
    )

    // An app is its maker's to give out or not. The host that is published is not without it.
    if (command === 'host') {
      process.exit(1)
    }
  }

  const built = spawnSync(
    [...made.command, '--release', '--config', linked.profile],
    {
      cwd: root,
      env: made.env,
      stdio: ['ignore', 'inherit', 'inherit'],
    }
  )

  if (built.exitCode !== 0) {
    process.exit(1)
  }

  return {
    binary: binaryOf(linked, 'release'),
    text,
  }
}

if (command === 'package') {
  // Found before anything is built, so that what is missing is said at once.
  const by = attempt(() => {
    if (process.platform === 'darwin' && !app.identifier) {
      throw new Error(
        'react-gpui: an app needs an identifier to be packaged; give it one in app.json, such as "com.example.notes"'
      )
    }

    return signer(values.notarize ?? false)
  })

  if (!(await bundle('production'))) {
    process.exit(1)
  }

  const { binary, text } = release()

  // Beside the bundle, which goes into the app as it is.
  writeFileSync(join(out, 'licenses.txt'), text)

  for (const made of attempt(() => pack(root, app, out, binary, by))) {
    console.log(`react-gpui: packaged ${made}`)
  }

  process.exit(0)
}

if (command === 'build') {
  if (!(await bundle('production'))) {
    process.exit(1)
  }

  console.log(`react-gpui: bundled ${entry} into ${out}`)
  process.exit(0)
}

const current = Object.entries(platforms).find(
  ([, name]) => name === process.platform
)?.[0]
const platform = values.platform ?? current

if (!(platform && platform in platforms)) {
  usage()
}

// ponytail: an app only starts on the system it is for. Starting a Windows or Linux app from a
// Mac needs a host built for that system and something to run it in, such as a virtual machine.
if (platform !== current) {
  console.error(
    `react-gpui: cannot start a ${platform} app on ${current} yet; run this on ${platform}`
  )
  process.exit(1)
}

if (!(await bundle('development'))) {
  process.exit(1)
}

const linked = attempt(() => link(root))
let host: ReturnType<typeof open> | undefined

/** The app's own host as it is developed, built by cargo: where it is, or nothing if it did not build. */
async function develop(
  crate: Parameters<typeof cargo>[1] & {
    name: string
  }
) {
  const made = cargo('build', crate)
  const child = spawn(made.command, {
    cwd: root,
    env: made.env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })

  return (await child.exited) === 0 ? binaryOf(crate, 'debug') : undefined
}

/** Opens the app in the host at `binary`. When the app quits, so does this. */
function open(binary: string) {
  const child = spawn([binary, join(out, 'index.js'), '--dev'], {
    cwd: root,
    stdin: 'pipe',
    stdout: 'inherit',
    stderr: 'inherit',
  })

  child.exited.then((code) => {
    // One that was stopped to be started again is not the end of the app.
    if (host === child) {
      process.exit(code)
    }
  })

  return child
}

/** Stops the host, and waits until it has. */
async function stop() {
  const running = host

  host = undefined
  running?.kill()
  await running?.exited
}

// The host built ahead needs no Rust; the app's own is built from source by cargo.
const first = 'binary' in linked ? linked.binary : await develop(linked)

if (!first) {
  process.exit(1)
}

host = open(first)

let timer: ReturnType<typeof setTimeout> | undefined
let building = Promise.resolve()

/** Bundles the app again and reloads it, a moment after the last change. */
function reload(file: string) {
  // An editor can touch several files, or one file several times, for a single save.
  clearTimeout(timer)
  timer = setTimeout(() => {
    building = building.then(async () => {
      if (await bundle('development')) {
        // The host reloads the bundle for every line it reads, and quits when this process ends.
        host?.stdin.write('reload\n')
        host?.stdin.flush()
        console.log(`react-gpui: reloaded after a change to ${file}`)
        followBundled()
      }
    })
  }, 50)
}

// A package of the workspace is outside the app's folder, and is what the bundle took it from,
// not the link to it in `node_modules`. The folders of those files are watched too.
const followed = new Set<string>()

function followBundled() {
  for (const file of bundled) {
    const folder = dirname(file)

    if (
      followed.has(folder) ||
      !relative(source, file).startsWith('..') ||
      BUILT.test(file) ||
      !existsSync(file)
    ) {
      continue
    }

    followed.add(folder)
    watch(folder, (_event, name) => {
      if (name && bundled.has(join(folder, name))) {
        reload(join(folder, name))
      }
    })
  }
}

followBundled()

watch(
  source,
  {
    recursive: true,
  },
  (_event, file) => {
    // Copying the assets raises an event for the folder they are copied from, which would rebuild
    // in a loop. A folder is skipped: a file added to it or removed from it has an event of its own.
    if (
      !file ||
      IGNORED.test(file) ||
      statSync(join(source, file), {
        throwIfNoEntry: false,
      })?.isDirectory()
    ) {
      return
    }

    reload(file)
  }
)

// The variables are in the app's root, which is not always where its source is, and in dot
// files, which the watch above passes over.
watch(root, (_event, file) => {
  if (file?.startsWith('.env')) {
    reload(file)
  }
})

// A reload starts the app's JavaScript again in the host that is running, so it cannot show a
// change to the host's own Rust, or to a package's: for that the host is built again and the
// app started again in it. A host that does not build leaves the app that is open as it was.
// ponytail: the crates are the ones the app had when this started. An app that gains or loses
// a package with Rust in it needs this started again.
async function rebuild(file: string) {
  if ('binary' in linked) {
    return
  }

  // Windows does not let cargo write over a program that is running.
  if (process.platform === 'win32') {
    await stop()
  }

  const binary = await develop(linked)

  if (!binary) {
    console.error(
      `react-gpui: the host did not build after a change to ${file}; it is built again at the next one`
    )

    return
  }

  await stop()
  host = open(binary)
  console.log(`react-gpui: restarted after a change to ${file}`)
}

let native: ReturnType<typeof setTimeout> | undefined

/** Builds the host again, a moment after the last change to the Rust in `crate`. */
function follow(crate: string) {
  watch(
    crate,
    {
      recursive: true,
    },
    (_event, file) => {
      if (!(file && RUST.test(file)) || BUILT.test(file)) {
        return
      }

      clearTimeout(native)
      native = setTimeout(() => {
        building = building.then(() => rebuild(join(crate, file)))
      }, 50)
    }
  )
}

for (const crate of 'binary' in linked ? [] : linked.crates) {
  follow(crate)
}
