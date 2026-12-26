// The licences of the Rust a host is built from, as the one file that goes with it: most of
// them ask that their text, or a notice of who wrote the code, is given out with the program.

import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Glob } from 'bun'

// What a crate keeps its licences in, and what it says beside them of who wrote it.
const LICENSE = /licen[cs]e|copying/iu
const NOTICE =
  /licen[cs]e|copying|copyright|notice|patents|authors|third.?party/iu
const CODE = /\.(?:[chs]|cc|cpp|js|json|py|rs|toml)$/iu
// What is in one of these is not in the program.
const TESTS = /(?:^|[-/])(?:benches|examples?|tests?)\//u
const OR = /\s+OR\s+|\s*\/\s*/u
const SPACE = /\s+/gu

/** What is used here of what `cargo metadata` prints. */
export interface Metadata {
  packages: {
    authors: string[]
    id: string
    license: string | null
    manifest_path: string
    name: string
    /** Where it is from, or nothing for one that is a folder on this computer. */
    source: string | null
    version: string
  }[]
  resolve: {
    root: string
  }
}

/** The licence files in a folder: in all of it, or beside what else is there. */
const kept = (folder: string, pattern: '*' | '**/*') =>
  [
    ...new Glob(pattern).scanSync({
      cwd: folder,
    }),
  ]
    .map((path) => path.replaceAll('\\', '/'))
    .filter(
      (path) =>
        NOTICE.test(basename(path)) && !CODE.test(path) && !TESTS.test(path)
    )
    .sort()
    .map((path) => ({
      name: path,
      text: readFileSync(join(folder, path), 'utf8').trim(),
    }))

/** Whether a file is a licence, and not only the name of one, as some crates have in theirs. */
const isLicense = ({ name, text }: { name: string; text: string }) =>
  LICENSE.test(basename(name)) && text.length > 500

/** The text of a licence a crate offers and leaves out, with who the crate says wrote it. */
function standard({ authors, license, name }: Metadata['packages'][number]) {
  const offered = license?.includes('AND') ? [] : (license?.split(OR) ?? [])
  const id = ['MIT', 'Apache-2.0'].find((one) => offered.includes(one))

  return id
    ? [
        {
          name: id,
          text: `Copyright (c) ${authors.join(', ') || `the authors of ${name}`}\n\n${readFileSync(join(import.meta.dir, 'licenses', `${id}.txt`), 'utf8').trim()}`,
        },
      ]
    : []
}

/**
 * What the file says, from what `cargo metadata` prints of the crate a host is built from, and
 * the crates it has no licence text for. A crate that is a folder on this computer is a
 * package's, whose licence is beside its `package.json`, or the app's own, which needs none.
 */
export function licenses({ packages, resolve }: Metadata) {
  const missing: string[] = []
  const listed: string[] = []
  // Each text once, whatever its line breaks, with the crates that have it.
  const texts = new Map<
    string,
    {
      of: string[]
      text: string
    }
  >()

  for (const crate of packages.toSorted((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (crate.id === resolve.root) {
      continue
    }

    const folder = dirname(crate.manifest_path)
    const title = `${crate.name} ${crate.version}`
    let files = kept(folder, crate.source ? '**/*' : '*')

    if (!crate.source && files.length === 0) {
      files = kept(dirname(folder), '*')
    }

    if (!files.some(isLicense)) {
      const left = standard(crate)

      files.push(...left)

      if (crate.source && left.length === 0) {
        missing.push(title)
      }
    }

    listed.push(crate.license ? `${title}: ${crate.license}` : title)

    for (const { name, text } of files) {
      const key = text.replace(SPACE, ' ')
      const same = texts.get(key) ?? {
        of: [],
        text,
      }

      same.of.push(`${title} (${name})`)
      texts.set(key, same)
    }
  }

  return {
    missing,
    text: [
      `This program is built from the Rust crates below, each under its own licence. The texts of the licences come after them. The source of a crate is at https://crates.io/crates, by its name and version.\n\n${listed.join('\n')}`,
      ...[...texts.values()].map(
        ({ of, text }) => `${of.join('\n')}\n\n${text}`
      ),
    ].join(`\n\n${'='.repeat(80)}\n\n`),
  }
}
