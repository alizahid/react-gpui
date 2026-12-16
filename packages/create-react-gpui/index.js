#!/usr/bin/env node
// `bun create react-gpui my-app`, or `npx create-react-gpui my-app`: copies `template` into a new
// folder, names the app after it and installs what it needs.
//
// It is JavaScript and not TypeScript because npx runs it with Node, which does not take types
// out of a file in `node_modules`.

import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'

const UNSAFE = /[^a-z0-9]+/gu
const EDGES = /^-|-$/gu
const FIRST = /(?:^|-)[a-z]/gu

const [directory, ...rest] = process.argv.slice(2)

/** Stops with what went wrong. */
function fail(/** @type {string} */ message) {
  console.error(message)
  process.exit(1)
}

if (!directory || directory.startsWith('-') || rest.length > 0) {
  fail(
    'usage: bun create react-gpui <directory>\n       npx create-react-gpui <directory>'
  )
}

const root = resolve(directory)

if (existsSync(root) && readdirSync(root).length > 0) {
  fail(`create-react-gpui: ${root} is not empty`)
}

const slug =
  basename(root).toLowerCase().replace(UNSAFE, '-').replace(EDGES, '') || 'app'
// `my-notes` is My Notes.
const name = slug.replace(FIRST, (start) =>
  start.replace('-', ' ').toUpperCase()
)
const { version } = JSON.parse(
  readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')
)
// Every package of react-gpui is in a line of releases with this one, and any of 0.1.x go
// together: this can be at 0.1.4 where another is still at 0.1.0.
const line = version.replace(/\d+$/u, '0')

cpSync(join(import.meta.dirname, 'template'), root, {
  recursive: true,
  // What is there when this runs in its own repository, and not in what is published.
  filter: (source) => !['dist', 'node_modules'].includes(basename(source)),
})
// npm leaves a `.gitignore` out of what it publishes, so the template's has another name.
renameSync(join(root, 'gitignore'), join(root, '.gitignore'))

for (const file of ['package.json', 'app.json', 'src/index.tsx']) {
  const path = join(root, file)

  writeFileSync(
    path,
    readFileSync(path, 'utf8')
      .replaceAll('template-slug', slug)
      .replaceAll('Template Name', name)
      .replaceAll('"workspace:*"', `"~${line}"`)
  )
}

const installed = spawnSync('bun', ['install'], {
  cwd: root,
  stdio: 'inherit',
  // On Windows, bun can be a script, which only a shell runs.
  shell: process.platform === 'win32',
})
const steps = [`cd ${relative(process.cwd(), root) || '.'}`, 'bun dev']

if (installed.error) {
  console.log('\nreact-gpui needs Bun, which is not installed: https://bun.sh')
}

if (installed.status !== 0) {
  steps.splice(1, 0, 'bun install')
}

console.log(
  `\n${name} is in ${root}. To start it:\n\n  ${steps.join('\n  ')}\n`
)
process.exit(installed.status ?? 1)
