#!/usr/bin/env bun
// `react-gpui build [dir]` bundles an app for the host, into `dist`.
// `react-gpui start [dir] [--platform macos|windows|linux]` bundles it, builds its host, opens
// it, and reloads it whenever a file in it changes.
//
// The host is the app's own: `link.ts` writes it, with the Rust of the app's packages in it.
// ponytail: `build` makes no host, since nothing packages an app to ship yet.
//
// The entry is `index` in the app's `src` directory, or in its root. The host looks up relative
// paths, such as an image's, beside the bundle. An imported file is copied there and the import
// is the path to it, and so is an `assets` directory beside the entry, for the fonts in it and
// for what is named by path, as in `<Image src="assets/logo.png">`.

import { cpSync, existsSync, rmSync, statSync, watch } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build, spawn } from 'bun'
import { link } from './link'

const platforms = {
  macos: 'darwin',
  windows: 'win32',
  linux: 'linux',
}
// Not worth a rebuild: the bundle itself, dependencies, and dot files such as `.turbo`.
const IGNORED = /^(?:dist|node_modules)(?:[\\/]|$)|(?:^|[\\/])\./u

function usage(): never {
  console.error(
    'usage: react-gpui build [dir]\n       react-gpui start [dir] [--platform macos|windows|linux]'
  )
  process.exit(2)
}

const { values, positionals } = (() => {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      options: {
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

if (command !== 'build' && command !== 'start') {
  usage()
}

const root = resolve(directory)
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

/** Bundles the app into `dist`. A failed build is reported and leaves no bundle behind. */
async function bundle(mode: 'production' | 'development') {
  // Start clean, so an asset deleted from the app is not left behind in the bundle.
  rmSync(out, {
    recursive: true,
    force: true,
  })

  // The bundle starts from a file that exists only here. It loads @react-gpui/core first, whatever
  // order the app imports things in: the globals it sets up must be there before React runs.
  const start = join(root, 'react-gpui-entry.ts')
  const result = await build({
    entrypoints: [start],
    files: {
      [start]: `import "@react-gpui/core";\nimport ${JSON.stringify(entry)};\n`,
    },
    outdir: out,
    naming: 'index.js',
    format: 'iife',
    target: 'browser',
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode),
    },
    throw: false,
  })

  if (!result.success) {
    console.error(result.logs.join('\n'))

    return false
  }

  if (existsSync(join(source, 'assets'))) {
    cpSync(join(source, 'assets'), join(out, 'assets'), {
      recursive: true,
    })
  }

  return true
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

const linked = (() => {
  try {
    return link(root)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
})()

// ponytail: the host is built from source by cargo, so starting an app needs Rust. Ship a
// prebuilt host for each platform, for an app whose packages have no Rust of their own.
const host = spawn(
  [
    'cargo',
    'run',
    '--manifest-path',
    linked.manifest,
    // Unless the folder to build into is set already, by the environment.
    ...(linked.target && !process.env.CARGO_TARGET_DIR
      ? ['--target-dir', linked.target]
      : []),
    '--',
    join(out, 'index.js'),
    '--dev',
  ],
  {
    cwd: root,
    env: {
      ...(linked.toolchain && {
        RUSTUP_TOOLCHAIN: linked.toolchain,
      }),
      ...process.env,
    },
    stdin: 'pipe',
    stdout: 'inherit',
    stderr: 'inherit',
  }
)
let timer: ReturnType<typeof setTimeout> | undefined
let building = Promise.resolve()

// ponytail: watches the app's own files. A change in a package it imports needs a save here too.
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

    // An editor can touch several files, or one file several times, for a single save.
    clearTimeout(timer)
    timer = setTimeout(() => {
      building = building.then(async () => {
        if (await bundle('development')) {
          // The host reloads the bundle for every line it reads, and quits when this process ends.
          host.stdin.write('reload\n')
          host.stdin.flush()
          console.log(`react-gpui: reloaded after a change to ${file}`)
        }
      })
    }, 50)
  }
)

process.exit(await host.exited)
