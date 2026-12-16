// What the reference tables show, for the pages and for their Markdown.

import schema from '@react-gpui/core/app.schema.json'

import { members } from './types'

export interface Row {
  /** In Markdown. */
  description: string
  name: string
  type: string
}

/**
 * What is in one of react-gpui's types, what is required first. `without` are types it is made
 * from to leave out.
 */
export const propsOf = (type: string, without?: string): Row[] =>
  members(type, without?.split(' '))
    .toSorted((a, b) => Number(a.optional) - Number(b.optional))
    .map(({ optional, ...member }) => ({
      ...member,
      name: optional ? `${member.name}?` : member.name,
    }))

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
