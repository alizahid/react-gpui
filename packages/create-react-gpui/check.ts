// Runs the command as npx does, with Node, and looks at the app it makes. `bun` is not on the
// path it is given, so nothing is installed.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync, which } from 'bun'

const folder = mkdtempSync(join(tmpdir(), 'create-react-gpui-'))
const node = which('node') ?? process.execPath
const create = (...args: string[]) =>
  spawnSync([node, join(import.meta.dirname, 'index.js'), ...args], {
    cwd: folder,
    env: {
      PATH: '',
    },
  })
const read = (file: string) =>
  readFileSync(join(folder, 'My_notes', file), 'utf8')
const { version } = JSON.parse(
  readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')
)
// The packages an app starts with may be behind this one in its line of releases.
const line = version.replace(/\d+$/u, '0')

try {
  const made = create('My_notes')
  const manifest = JSON.parse(read('package.json'))

  assert.match(
    made.stdout.toString(),
    /cd My_notes\n\s+bun install\n\s+bun dev/u
  )
  assert.equal(manifest.name, 'my-notes')
  assert.equal(manifest.dependencies['@react-gpui/core'], `~${line}`)
  assert.equal(manifest.dependencies['@react-gpui/ui'], `~${line}`)
  assert.equal(manifest.devDependencies['@react-gpui/host'], `~${line}`)
  assert.equal(JSON.parse(read('app.json')).name, 'My Notes')
  assert.equal(JSON.parse(read('app.json')).identifier, 'com.example.my-notes')
  assert.match(read('src/index.tsx'), /title="My Notes"/u)
  assert.match(read('.gitignore'), /node_modules/u)
  assert.equal(read('CLAUDE.md'), '@AGENTS.md\n')
  // The docs give the same text to an app that was not made with this.
  assert.ok(
    readFileSync(
      join(import.meta.dirname, '../../apps/docs/src/content/agents.mdx'),
      'utf8'
    ).includes(read('AGENTS.md'))
  )
  assert.ok(!existsSync(join(folder, 'My_notes/gitignore')))

  // What is in a folder already is not written over.
  assert.equal(create('My_notes').exitCode, 1)
  assert.equal(create().exitCode, 1)
} finally {
  rmSync(folder, {
    recursive: true,
  })
}

console.log('create-react-gpui: all checks passed')
