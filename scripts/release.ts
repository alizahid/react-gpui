// `bun run release` releases what the notes in `.changeset` say, which `bun run changeset` writes.
// `--dry-run` says what that is and does nothing.
//
// Changesets does the versions, the changelogs, the tags and the publishing. Here is what it does
// not know: a host built ahead has the Rust of other packages in it, only bun packs
// `workspace:~` as a version, and it makes GitHub releases in an action of its own only.
//
// What is done already is left alone, so a release that stopped halfway is finished by running
// this again.

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CryptoHasher, Glob, spawnSync } from 'bun'

interface Manifest {
  devDependencies?: Record<string, string>
  files: string[]
  name: string
  'react-gpui'?: {
    crate?: string
    rust?: string
  }
  rust?: Record<string, string>
  version: string
}

interface Release {
  name: string
  newVersion: string
  oldVersion: string
  /** `none` is a package that only uses one that is released. */
  type?: string
}

interface Plan {
  plan: {
    kind: string
    name: string
    tarball?: object
    version: string
  }[][]
}

const PATCH = /\.\d+$/u

/** Runs a command and gives what it printed. One that fails stops everything. */
function run(cwd: string, ...command: string[]) {
  const { exitCode, stderr, stdout } = spawnSync(command, {
    cwd,
  })

  if (exitCode !== 0) {
    throw new Error(`${command.join(' ')}\n${stderr}${stdout}`)
  }

  return stdout.toString().trim()
}

/** Runs a command that has something to show, or to ask. */
function show(cwd: string, ...command: string[]) {
  const { exitCode } = spawnSync(command, {
    cwd,
    stdio: ['inherit', 'inherit', 'inherit'],
  })

  if (exitCode !== 0) {
    throw new Error(`${command.join(' ')} failed`)
  }
}

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

/** A host built ahead for one system: `@react-gpui/host-darwin-arm64`. */
const isBuilt = (name: string) => name.startsWith('@react-gpui/host-')

const tagOf = ({ name, version }: { name: string; version: string }) =>
  `${name}@${version}`

/** The packages npm has. */
function packages(root: string) {
  return [
    ...new Glob('packages/*/package.json').scanSync({
      cwd: root,
    }),
  ]
    .sort()
    .map((path) => {
      const manifest: Manifest = json(join(root, path))

      return {
        ...manifest,
        folder: path.replaceAll('\\', '/').replace('/package.json', ''),
      }
    })
}

/** Whether any of these paths is not what it was at the last release of a package. */
const changed = (
  root: string,
  last: { name: string; version: string },
  paths: string[]
) =>
  // One that was never released has no tag, whatever version its first one goes up from.
  !run(root, 'git', 'tag', '--list', tagOf(last)) ||
  run(
    root,
    'git',
    'diff',
    '--name-only',
    tagOf(last),
    'HEAD',
    '--',
    ...paths
  ) !== ''

/** The packages that changed since their last release. */
export function changes(root: string) {
  const all = packages(root)
  const host = all.find(({ name }) => name === '@react-gpui/host')

  return all
    .filter((one) => {
      const paths = [...one.files, 'license', 'package.json', 'readme.md'].map(
        (file) => join(one.folder, file)
      )

      if (isBuilt(one.name)) {
        paths.push(
          'Cargo.lock',
          'rust-toolchain.toml',
          ...(host?.files ?? []).map((file) => join('packages/host', file)),
          ...all.flatMap((other) => {
            const crate = other['react-gpui']?.crate

            return crate && host?.devDependencies?.[other.name]
              ? [join(other.folder, crate)]
              : []
          })
        )
      }

      return changed(root, one, paths)
    })
    .map(({ name }) => name)
}

/** Stops for notes that would release packages which do not go together. */
export function verify(root: string, releases: Release[]) {
  const next = new Map(releases.map((one) => [one.name, one.newVersion]))
  const without = changes(root).filter((name) => !next.has(name))
  const built = without.find(isBuilt)

  if (built) {
    throw new Error(
      `the Rust in ${built} changed, and no note in .changeset releases it`
    )
  }

  // An app takes any 0.1.x of each, so the packages start 0.2 together.
  const lines = new Set(
    packages(root).map(({ name, version }) =>
      (next.get(name) ?? version).replace(PATCH, '')
    )
  )

  if (lines.size > 1) {
    throw new Error(
      `the packages would be at ${[...lines].join(' and ')}; a note that starts a line has every package in it`
    )
  }

  return without
}

/**
 * Says in each package which release its Rust last changed in, and in a host built ahead which
 * of those it has. The command line builds a host from source when it has older Rust.
 */
export function record(root: string, releases: Release[]) {
  const write = (folder: string, change: (manifest: Manifest) => void) => {
    const path = join(root, folder, 'package.json')
    const manifest: Manifest = json(path)

    change(manifest)
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
  }
  const released = packages(root).flatMap((one) => {
    const found = releases.find(({ name }) => name === one.name)

    return found
      ? [
          {
            ...one,
            last: {
              name: one.name,
              version: found.oldVersion,
            },
          },
        ]
      : []
  })

  for (const { folder, last, 'react-gpui': native, version } of released) {
    if (native?.crate && changed(root, last, [join(folder, native.crate)])) {
      write(folder, (manifest) => {
        manifest['react-gpui'] = {
          ...native,
          rust: version,
        }
      })
    }
  }

  const host: Manifest = json(join(root, 'packages/host/package.json'))

  for (const { folder, name } of released) {
    if (isBuilt(name)) {
      write(folder, (manifest) => {
        manifest.rust = Object.fromEntries(
          packages(root)
            .filter(
              (one) =>
                one['react-gpui']?.crate && host.devDependencies?.[one.name]
            )
            .map((one) => [one.name, one.version])
        )
      })
    }
  }
}

/** What a package's changelog says of a version, for its GitHub release. */
export function notesOf(changelog: string, version: string) {
  const [, after = ''] = changelog.split(`\n## ${version}\n`)

  return after.split('\n## ')[0].trim()
}

/** Asks Changesets for something it answers in a file. */
function ask<T>(root: string, scratch: string, ...command: string[]): T {
  const output = join(scratch, `${command[0]}.json`)

  run(root, 'bun', 'changeset', ...command, '--output', output)

  return json(output)
}

/** Stops for what would stop the release later, once some of it was out. */
function ready(root: string) {
  if (run(root, 'git', 'status', '--porcelain')) {
    throw new Error('there are changes that are not committed')
  }
  if (run(root, 'git', 'branch', '--show-current') !== 'main') {
    throw new Error('a release is made from main')
  }

  run(root, 'git', 'fetch', '--tags', 'origin', 'main')

  if (run(root, 'git', 'rev-list', 'HEAD..origin/main')) {
    throw new Error(
      'origin/main has commits that are not here; pull them first'
    )
  }

  run(root, 'gh', 'auth', 'status')

  try {
    run(root, 'npm', 'whoami')
  } catch (cause) {
    throw new Error('not signed in to npm; run `npm login`', {
      cause,
    })
  }
}

/** Checks everything, and builds what is not in the repository and is to be published. */
function build(root: string, names: string[]) {
  for (const script of ['check', 'typecheck', 'test']) {
    show(root, 'bun', 'run', script)
  }

  if (names.some(isBuilt)) {
    // It has a `Cargo.lock` of its own, copied once, which may be older than the one here.
    rmSync(join(root, 'packages/host/.react-gpui'), {
      force: true,
      recursive: true,
    })
    show(root, 'bun', 'run', 'prebuilt')
  }
}

/** Gives what is released its version, in one commit with a tag for each package. */
function bump(root: string, releases: Release[]) {
  show(root, 'bun', 'changeset', 'version')

  // Changesets has only the one name for it. A Mac finds the file by either, so the next release
  // adds to this one.
  for (const { folder } of packages(root)) {
    if (existsSync(join(root, folder, 'CHANGELOG.md'))) {
      renameSync(
        join(root, folder, 'CHANGELOG.md'),
        join(root, folder, 'changelog.md')
      )
    }
  }

  record(root, releases)
  // bun packs the versions `workspace:~` stands for from the lockfile.
  show(root, 'bun', 'install')
  run(root, 'git', 'add', '--all')
  // What the hook does, the checks have done.
  run(
    root,
    'git',
    'commit',
    '--no-verify',
    '-m',
    'Release packages',
    '-m',
    releases.map((one) => `${one.name}@${one.newVersion}`).join('\n')
  )
  show(root, 'bun', 'changeset', 'git-tag')
}

/** Puts every released version where it is not yet: on GitHub, on npm, and among the releases. */
function publish(root: string, scratch: string) {
  // Before anything is on npm, where it cannot be taken back.
  run(root, 'git', 'push', '--atomic', '--follow-tags', 'origin', 'main')

  const plan = ask<Plan>(root, scratch, 'publish-plan')
  const all = packages(root)

  for (const one of plan.plan.flat()) {
    const folder = all.find(({ name }) => name === one.name)?.folder ?? ''
    const path = `${one.name.replace('/', '-')}.tgz`

    run(
      join(root, folder),
      'bun',
      'pm',
      'pack',
      '--filename',
      join(scratch, path)
    )
    one.tarball = {
      integrity: `sha256-${new CryptoHasher('sha256').update(readFileSync(join(scratch, path))).digest('base64')}`,
      path,
    }
  }

  if (plan.plan.length > 0) {
    writeFileSync(join(scratch, 'publish-plan.json'), JSON.stringify(plan))
    show(root, 'bun', 'changeset', 'publish', '--from-pack-dir', scratch)
  }

  const there = run(
    root,
    'gh',
    'api',
    '--paginate',
    'repos/{owner}/{repo}/releases',
    '--jq',
    '.[].tag_name'
  ).split('\n')

  for (const one of all) {
    // A host built ahead has the changes of the packages it is built from, which say them.
    if (isBuilt(one.name) || there.includes(tagOf(one))) {
      continue
    }

    show(
      root,
      'gh',
      'release',
      'create',
      tagOf(one),
      '--verify-tag',
      '--title',
      `${one.name} ${one.version}`,
      '--notes',
      notesOf(
        readFileSync(join(root, one.folder, 'changelog.md'), 'utf8'),
        one.version
      ),
      // The repository's page shows one as the latest.
      `--latest=${one.name === '@react-gpui/core'}`
    )
  }
}

function release(root: string, scratch: string, dry: boolean) {
  if (!dry) {
    ready(root)
  }

  const releases = ask<{
    releases: Release[]
  }>(root, scratch, 'status', '--allow-no-changes').releases.filter(
    ({ type }) => type !== 'none'
  )
  const without = verify(root, releases)
  const left = ask<Plan>(root, scratch, 'publish-plan')
    .plan.flat()
    .filter(({ name }) => !releases.some((one) => one.name === name))

  for (const { name, newVersion } of releases) {
    console.log(`${name} ${newVersion}`)
  }
  for (const one of left) {
    console.log(`${tagOf(one)}, which is released and not on npm yet`)
  }
  for (const name of without) {
    console.log(`${name} changed, and no note in .changeset releases it`)
  }
  if (dry) {
    return
  }

  const names = [...releases, ...left].map(({ name }) => name)

  if (names.length > 0) {
    // biome-ignore lint/suspicious/noAlert: it is asked in a terminal
    if (!confirm('Release these?')) {
      return
    }

    build(root, names)
  }
  if (releases.length > 0) {
    bump(root, releases)
  }

  publish(root, scratch)
}

if (import.meta.main) {
  const scratch = mkdtempSync(join(tmpdir(), 'react-gpui-release-'))

  try {
    release(
      join(import.meta.dirname, '..'),
      scratch,
      process.argv.includes('--dry-run')
    )
  } catch (error) {
    console.error(`release: ${error instanceof Error ? error.message : error}`)
    process.exitCode = 1
  } finally {
    rmSync(scratch, {
      recursive: true,
    })
  }
}
