// Gives every package the version release-it has just given the root: they are released as one.
//
// The packages that go together are a line of releases, as Expo's are an SDK: 0.1.x until
// 0.2.0, and so on past 1.0.0. A package asks for the others by that line, `~0.1.0`, and the
// host built ahead is taken by an app whose packages are in its line.

import { readFileSync, writeFileSync } from 'node:fs'
import { Glob } from 'bun'

const OWN = /^ {2}"version": "[^"]*"/mu
const [version] = process.argv.slice(2)

if (!version) {
  throw new Error('usage: bun scripts/version.ts <version>')
}

for (const path of new Glob('packages/*/package.json').scanSync()) {
  const text = readFileSync(path, 'utf8')

  if (!OWN.test(text)) {
    throw new Error(`${path} has no version`)
  }

  writeFileSync(path, text.replace(OWN, `  "version": "${version}"`))
}
