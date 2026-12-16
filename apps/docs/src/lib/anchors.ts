// Where each type is written about, so that its name in a table can link there. It is read from
// the pages: a type is on the page that has it in `<Types>` or `<Props>`.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { hrefOf, pages } from '~/nav'
import { idOf } from './id'

const HEADING_OR_COMPONENT =
  /^(?:#{2,} (?<heading>.+)|<(?<component>Props|Types) (?:of|names)="(?<names>[^"]+)".*)$/gmu

function read() {
  const found = new Map<string, string>()
  // The reference pages first, so a type that is on two pages links to the reference.
  const ordered = pages.toSorted(
    (a, b) =>
      Number(b.slug.startsWith('reference/')) -
      Number(a.slug.startsWith('reference/'))
  )

  for (const { slug } of ordered) {
    const text = readFileSync(
      join(process.cwd(), 'src/content', `${slug || 'index'}.mdx`),
      'utf8'
    )
    let heading = ''

    for (const { groups = {} } of text.matchAll(HEADING_OR_COMPONENT)) {
      if (groups.heading) {
        heading = `#${idOf(groups.heading)}`
        continue
      }

      for (const name of groups.names.split(' ')) {
        if (!found.has(name)) {
          const at = groups.component === 'Types' ? `#${typeId(name)}` : heading

          found.set(name, `${hrefOf(slug)}${at}`)
        }
      }
    }
  }

  return found
}

/** The id of a type's row in a `<Types>` table. */
export const typeId = (name: string) => `type-${name.toLowerCase()}`

let anchors: Map<string, string> | undefined

export function anchorOf(name: string) {
  anchors ??= read()

  return anchors.get(name)
}
