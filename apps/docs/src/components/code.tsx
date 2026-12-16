import Link from 'next/link'

import { anchorOf } from '~/lib/anchors'
import { format } from '~/lib/format'

// Split on the names of types, leaving strings whole.
const PARTS = /(?<part>'[^']*'|"[^"]*"|`[^`]*`|\b[A-Z]\w*)/u

/** Code in a table cell: laid out over lines, with a link from every type that is written about. */
export function Code({ children }: { children: string }) {
  const code = format(children)
  return (
    <code className="whitespace-pre">
      {code.split(PARTS).map((part, index) => {
        const href = index % 2 ? anchorOf(part) : undefined

        return href ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a string do not move
          <Link href={href} key={index}>
            {part}
          </Link>
        ) : (
          part
        )
      })}
    </code>
  )
}
