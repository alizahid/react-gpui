import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const HEADING = /^#/gmu
// Changesets heads each list "Patch Changes" and the like.
const CHANGES = /(?<=^#+ (?:Major|Minor|Patch)) Changes$/gmu
// The commit it starts an entry with, or names what it updated by. The first has a colon,
// which is dropped.
const COMMIT =
  /(?<=^- (?:Updated dependencies \[)?)(?<commit>[0-9a-f]{7,40})(?::|(?=\]))/gmu

/** The changelog of each package, which Changesets writes, under the package's name. */
export const changelog = () =>
  globSync('../../packages/*/changelog.md', {
    cwd: process.cwd(),
  })
    // A host built ahead has the changes of the packages it is built from.
    .filter((path) => !path.includes('host-'))
    .sort()
    .map((path) =>
      readFileSync(join(process.cwd(), path), 'utf8')
        .replace(HEADING, '##')
        .replace(CHANGES, '')
        .replace(
          COMMIT,
          '[$<commit>](https://github.com/alizahid/react-gpui/commit/$<commit>)'
        )
        .trim()
    )
    .join('\n\n') || 'Nothing has been released yet.'
