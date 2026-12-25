// The release script's self-check, part of `bun run test`: which packages a change is in, and
// what stops a release, in a repository made for it. Nothing leaves this computer.

import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'bun'
import { changes, notesOf, record, verify } from './release'

const root = mkdtempSync(join(tmpdir(), 'react-gpui-release-'))
const git = (...args: string[]) => {
  const done = spawnSync(
    [
      'git',
      '-c',
      'user.name=check',
      '-c',
      'user.email=check@localhost',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    {
      cwd: root,
    }
  )

  assert.equal(done.exitCode, 0, done.stderr.toString())
}
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), {
    recursive: true,
  })
  writeFileSync(join(root, path), text)
}
const read = (folder: string) =>
  JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'))
const commit = (message: string) => {
  git('add', '--all')
  git('commit', '-m', message)
}
const change = (path: string) => {
  put(path, `${Math.random()}`)
  commit(path)
}
/** Gives packages a version and a tag, as Changesets does. */
const release = (newVersion: string, ...folders: string[]) => {
  const releases = folders.map((folder) => {
    const { name, version: oldVersion } = read(`packages/${folder}`)

    return {
      name,
      newVersion,
      oldVersion,
    }
  })

  verify(root, releases)

  for (const folder of folders) {
    put(
      `packages/${folder}/package.json`,
      JSON.stringify({
        ...read(`packages/${folder}`),
        version: newVersion,
      })
    )
  }

  record(root, releases)
  commit('Release')

  for (const { name } of releases) {
    git('tag', `${name}@${newVersion}`)
  }
}

try {
  for (const [folder, rest] of Object.entries({
    core: {
      files: ['src'],
    },
    host: {
      devDependencies: {
        '@react-gpui/networking': 'workspace:*',
      },
      files: ['src'],
    },
    'host-darwin-arm64': {
      files: ['react-gpui'],
    },
    networking: {
      files: ['native', 'src'],
      'react-gpui': {
        crate: 'native',
      },
    },
  })) {
    put(
      `packages/${folder}/package.json`,
      JSON.stringify({
        name: `@react-gpui/${folder}`,
        version: '0.0.0',
        ...rest,
      })
    )
  }

  git('init', '-b', 'main')
  change('packages/networking/native/lib.rs')

  const all = ['core', 'host', 'host-darwin-arm64', 'networking']

  // A package that was never released goes with the others or not at all.
  assert.throws(() => release('0.1.0', 'core', 'host', 'networking'), /Rust/u)
  release('0.1.0', ...all)
  assert.deepEqual(changes(root), [])

  // What npm does not get is no change.
  change('packages/core/check.ts')
  assert.deepEqual(changes(root), [])

  // JavaScript is in its package alone.
  change('packages/networking/src/fetch.ts')
  assert.deepEqual(changes(root), ['@react-gpui/networking'])
  release('0.1.1', 'networking')
  assert.equal(read('packages/networking')['react-gpui'].rust, '0.1.0')

  // Rust is in the host built ahead too, which has to go out with it.
  change('packages/networking/native/lib.rs')
  assert.deepEqual(changes(root), [
    '@react-gpui/host-darwin-arm64',
    '@react-gpui/networking',
  ])
  assert.throws(() => release('0.1.2', 'networking'), /host-darwin-arm64/u)
  release('0.1.2', 'networking', 'host-darwin-arm64')
  assert.equal(read('packages/networking')['react-gpui'].rust, '0.1.2')
  assert.deepEqual(read('packages/host-darwin-arm64').rust, {
    '@react-gpui/networking': '0.1.2',
  })

  change('packages/host/src/lib.rs')
  assert.deepEqual(changes(root), [
    '@react-gpui/host-darwin-arm64',
    '@react-gpui/host',
  ])
  release('0.1.3', 'host', 'host-darwin-arm64')

  // A change without a note is said, and does not stop the others.
  change('packages/core/src/index.ts')
  assert.deepEqual(verify(root, []), ['@react-gpui/core'])

  // A line has every package in it.
  assert.throws(() => release('0.2.0', 'core'), /every package/u)

  // One that is new as a line starts goes up from the line before it, as the others do.
  put(
    'packages/ui/package.json',
    JSON.stringify({ files: ['src'], name: '@react-gpui/ui', version: '0.1.0' })
  )
  change('packages/ui/src/index.ts')
  assert.throws(() => release('0.2.0', ...all), /every package/u)
  release('0.2.0', ...all, 'ui')
  assert.deepEqual(changes(root), [])
} finally {
  rmSync(root, {
    recursive: true,
  })
}

assert.equal(
  notesOf('# core\n\n## 0.1.1\n\n- Two\n\n## 0.1.0\n\n- One\n', '0.1.1'),
  '- Two'
)

console.log('release: all checks passed')
