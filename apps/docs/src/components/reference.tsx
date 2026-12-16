import type { Row, System } from '~/lib/rows'
import { propsOf, settingsOf } from '~/lib/rows'
import { source } from '~/lib/types'
import { Markdown } from './markdown'
import { Table } from './table'

function Reference({ rows }: { rows: Row[] }) {
  return (
    <Table className="w-full min-w-2xl">
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ description, name, type }) => (
          <tr key={name}>
            <td>
              <code>{name}</code>
            </td>
            <td>
              <code>{type}</code>
            </td>
            <td className="space-y-2">
              <Markdown>{description}</Markdown>
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

// What a page in `content` can have from the code. `src/lib/markdown.ts` writes each of them for
// agents, so one that is added here goes there too.

/** A table of what is in one of react-gpui's types. */
export const Props = ({ of, without }: { of: string; without?: string }) => (
  <Reference rows={propsOf(of, without)} />
)

/** A table of what can be in `app.json`. */
export const AppJson = ({ of }: { of?: System }) => (
  <Reference rows={settingsOf(of)} />
)

/** Types as they are written in the code. */
export const Types = ({ names }: { names: string }) => (
  <Markdown>
    {`\`\`\`ts\n${names.split(' ').map(source).join('\n\n')}\n\`\`\``}
  </Markdown>
)
