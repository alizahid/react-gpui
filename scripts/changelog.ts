// Writes what changed since the last release at the top of changelog.md, one line a commit, as
// release-it writes the notes of the GitHub release.

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const TITLE = '# Changelog\n'
const [version] = process.argv.slice(2)

if (!version) {
  throw new Error('usage: bun scripts/changelog.ts <version>')
}

const git = (...rest: string[]) =>
  spawnSync('git', rest, {
    encoding: 'utf8',
  }).stdout.trim()
// The tag of the last release, or nothing before the first: then it is every commit.
const last = git('describe', '--tags', '--abbrev=0')
const commits = git(
  'log',
  '--pretty=format:* %s (%h)',
  ...(last ? [`${last}..HEAD`] : [])
)
const before = readFileSync('changelog.md', 'utf8')

if (!before.startsWith(TITLE)) {
  throw new Error('changelog.md does not start with its title')
}

writeFileSync(
  'changelog.md',
  `${TITLE}\n## ${version} (${new Date().toLocaleDateString('sv')})\n\n${commits}\n${before.slice(TITLE.length)}`
)
