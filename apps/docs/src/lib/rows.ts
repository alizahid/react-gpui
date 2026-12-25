// What the reference tables show, for the pages and for their Markdown.

import schema from '@react-gpui/core/app.schema.json'

import { alias, members } from './types'

export interface Row {
  default?: string
  /** In Markdown. */
  description: string
  name: string
  type: string
}

const NEXT_CASE = /\n(?=For )/gu
/** Types by name, with what each is and the first paragraph of the comment on it. */
export const typesOf = (names: string[]): Row[] =>
  names.map((name) => {
    const { description, type } = alias(name)

    return {
      // GPUI ends no line with a period before the next "For …", so those stay apart.
      description: description.split('\n\n')[0].replaceAll(NEXT_CASE, '  \n'),
      name,
      type,
    }
  })

/**
 * What is in one of react-gpui's types, what is required first. `without` are types it is made
 * from to leave out.
 */
export function propsOf(type: string, without?: string): Row[] {
  const found = members(type, without?.split(' '))

  if (!found[0]) {
    throw new Error(`docs: there is nothing in ${type} for a table`)
  }

  return found
    .toSorted((a, b) => Number(a.optional) - Number(b.optional))
    .map(({ description, optional, ...member }) => ({
      ...member,
      description,
      name: optional ? `${member.name}?` : member.name,
    }))
}

export type System = 'linux' | 'macos' | 'windows'

interface Setting {
  description: string
  type: string | string[]
}

/** What can be in `app.json`, or in what it has for one system. */
export function settingsOf(system?: System): Row[] {
  const all: Record<string, Setting> = system
    ? schema.properties[system].properties
    : schema.properties

  return Object.entries(all).map(([name, { description, type }]) => ({
    description,
    name: system ? `${system}.${name}` : name,
    type: [type].flat().join(' | '),
  }))
}
