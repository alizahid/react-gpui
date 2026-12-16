import { typeId } from '~/lib/anchors'
import type { Row, System } from '~/lib/rows'
import { propsOf, settingsOf, typesOf } from '~/lib/rows'
import { Code } from './code'
import { Markdown } from './markdown'
import { Table } from './table'

function Reference({ rows }: { rows: Row[] }) {
  const defaulted = rows.some((row) => row.default)

  return (
    <Table className="w-full min-w-2xl">
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          {defaulted ? <th>Default</th> : null}
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ default: fallback, description, name, type }) => (
          <tr key={name}>
            <td>
              <code>{name}</code>
            </td>
            <td>
              <Code>{type}</Code>
            </td>
            {defaulted ? (
              <td>
                {/* A value broken at a hyphen reads as another one. */}
                {fallback ? (
                  <code className="whitespace-nowrap">{fallback}</code>
                ) : null}
              </td>
            ) : null}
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

/** A table of types that are not objects, such as the values a style can take. */
export function Types({ names }: { names: string }) {
  const rows = typesOf(names.split(' '))
  const described = rows.some(({ description }) => description)

  return (
    <Table className="w-full min-w-2xl">
      <thead>
        <tr>
          <th>Type</th>
          <th>Definition</th>
          {described ? <th>Description</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ description, name, type }) => (
          <tr id={typeId(name)} key={name}>
            <td>
              <code>{name}</code>
            </td>
            <td>
              <Code>{type}</Code>
            </td>
            {described ? (
              <td className="space-y-2">
                <Markdown>{description}</Markdown>
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </Table>
  )
}
