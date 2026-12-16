import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const HEADING = /^#/gmu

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
        .trim()
    )
    .join('\n\n') || 'Nothing has been released yet.'
