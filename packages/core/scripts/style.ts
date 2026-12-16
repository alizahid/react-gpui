// Writes `src/style.gen.ts` from `style.schema.json`, which is GPUI's own schema of its
// `StyleRefinement`: the types of a style, and the table `style.ts` sends one by.
//
// The values are GPUI's, with the names of its enums in kebab-case. The keys are GPUI's fields
// in camelCase, laid flat: what GPUI nests, a size's `width` or a text's `font_size`, is a key
// of its own. The names that are not GPUI's are all in the tables below.

import { readFileSync, writeFileSync } from 'node:fs'

interface Schema {
  $ref?: string
  anyOf?: Schema[]
  const?: unknown
  description?: string
  enum?: unknown[]
  items?: Schema
  oneOf?: Schema[]
  pattern?: string
  patternProperties?: Record<string, Schema>
  properties?: Record<string, Schema>
  required?: string[]
  type?: string | string[]
}

const root: Schema & {
  $defs: Record<string, Schema>
} = JSON.parse(
  readFileSync(new URL('../style.schema.json', import.meta.url), 'utf8')
)
const defs = root.$defs

/**
 * How the fields of what GPUI nests are named, where `*` is the field's own name, and what
 * all of them at once are called. The rest are `padding*` and `padding`, by the field's name.
 */
const nested: Record<string, [each: string, all?: string]> = {
  border_widths: ['border*Width', 'borderWidth'],
  corner_radii: ['border*Radius', 'borderRadius'],
  // Not a refinement, but GPUI's own helpers set one axis and leave the other to the grid.
  grid_location: ['grid*'],
  inset: ['*', 'inset'],
  max_size: ['max*', 'maxSize'],
  min_size: ['min*', 'minSize'],
  size: ['*', 'size'],
  text: ['*'],
}

/** Where CSS has the better name for a field of GPUI's. */
const renamed: Record<string, string> = {
  'gap.height': 'rowGap',
  'gap.width': 'columnGap',
  grid_cols: 'gridColumns',
  grid_rows: 'gridRows',
  mouse_cursor: 'cursor',
  'text.background_color': 'textBackgroundColor',
  'text.font_features': 'fontFeatureSettings',
}

/** Keys GPUI has no field for, each one of its helpers: the type, the fields set, the words. */
const helpers: Record<string, [type: string, paths: string[], about: string]> =
  {
    flex: [
      '1',
      ['flex_grow', 'flex_shrink', 'flex_basis'],
      "GPUI's `flex_1`: grows and shrinks as needed, whatever its own size.",
    ],
    marginX: [
      'Length',
      ['margin.left', 'margin.right'],
      "GPUI's `mx`: the left and right margins.",
    ],
    marginY: [
      'Length',
      ['margin.top', 'margin.bottom'],
      "GPUI's `my`: the top and bottom margins.",
    ],
    paddingX: [
      'DefiniteLength',
      ['padding.left', 'padding.right'],
      "GPUI's `px`: the left and right padding.",
    ],
    paddingY: [
      'DefiniteLength',
      ['padding.top', 'padding.bottom'],
      "GPUI's `py`: the top and bottom padding.",
    ],
  }

/** Values that are written shorter than GPUI's own type, which `style.ts` makes of them. */
const typed: Record<string, string> = {
  // GPUI keeps a background's fields to itself, so `background.ts` and the host make one.
  background: 'Background',
  // GPUI's is a list of a tag and a number. A tag alone is that feature on.
  fontFeatureSettings: '(string | [tag: string, value: number])[]',
  // GPUI's `grid_cols` and `grid_rows`: a number is that many equal tracks.
  gridColumns: 'number | GridTemplate',
  gridRows: 'number | GridTemplate',
}

const replaced: Record<string, string> = {
  Fill: 'Background',
  Pixels: 'number',
  Rgba: 'Color',
}
const skipped = new Set([
  'Background',
  'BackgroundTag',
  'Fill',
  'FontFeatures',
  'GridLocation',
  'LinearColorStop',
  'Pixels',
  'Rgba',
])

const UNDERSCORE = /_(?<letter>[a-z0-9])/gu
const UNITS = /\((?<units>(?:px|rem|%)(?:\|(?:px|rem|%))*)\)\)?\$$/u
const NAME = /[^A-Za-z0-9]+(?<letter>[A-Za-z0-9])/gu
const CAPITAL = /(?<!^)[A-Z]/gu

const camel = (name: string) =>
  name.replace(UNDERSCORE, (_, letter: string) => letter.toUpperCase())
const capital = (name: string) => name[0].toUpperCase() + name.slice(1)
const small = (name: string) => name[0].toLowerCase() + name.slice(1)
/** `RowReverse` as `row-reverse`. `style.ts` turns it back. */
const kebab = (name: string) =>
  name.replace(CAPITAL, (letter) => `-${letter}`).toLowerCase()
const named = (ref: string) => {
  const name = ref.slice('#/$defs/'.length)

  return (
    replaced[name] ??
    name.replace(NAME, (_, letter: string) => letter.toUpperCase())
  )
}
const target = (schema: Schema) =>
  schema.$ref ? defs[schema.$ref.slice('#/$defs/'.length)] : schema

/** A field's schema without the `null` an optional one may be. */
function present(schema: Schema): Schema {
  const rest = schema.anyOf?.filter((option) => option.type !== 'null')

  if (rest?.length === 1) {
    return rest[0]
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((one) => one !== 'null')

    return {
      ...schema,
      type: types.length === 1 ? types[0] : types,
    }
  }

  return schema
}

const units = (schema: Schema) =>
  schema.type === 'string'
    ? UNITS.exec(schema.pattern ?? '')?.groups?.units.split('|')
    : undefined

/** The fields of what has fields, and nothing else: not a map, not one of several. */
const fields = (schema: Schema) =>
  schema.type === 'object' && schema.properties ? schema.properties : undefined

/** One of several by name: an enum of GPUI's, some of whose names may hold a value. */
const variants = (schema: Schema) =>
  schema.oneOf?.every(
    (option) => typeof option.const === 'string' || fields(option)
  )
    ? schema.oneOf
    : undefined

const comment = (text: string | undefined, indent = '') =>
  text
    ? `${indent}/**\n${text
        .replaceAll('*/', '*\\/')
        .split('\n')
        .map((line) => `${indent} * ${line}`.trimEnd())
        .join('\n')}\n${indent} */\n`
    : ''

function object(schema: Schema, indent: string, rename = camel): string {
  const required = new Set(schema.required)
  const lines = Object.entries(fields(schema) ?? {})
    .sort(([a], [b]) => rename(a).localeCompare(rename(b)))
    .map(
      ([name, field]) =>
        `${comment(field.description, `${indent}  `)}${indent}  ${rename(name)}${required.has(name) ? '' : '?'}: ${type(present(field), `${indent}  `)}`
    )

  return `{\n${lines.join('\n')}\n${indent}}`
}

function type(schema: Schema, indent = ''): string {
  if (schema.$ref) {
    return named(schema.$ref)
  }
  if (typeof schema.const === 'string') {
    return JSON.stringify(kebab(schema.const))
  }

  const options = variants(schema)

  if (options) {
    // A name that holds a value is a field in camelCase: `{ truncateStart: '…' }`.
    return options
      .map((option) =>
        fields(option) ? object(option, indent, small) : type(option, indent)
      )
      .join(' | ')
  }
  if (schema.oneOf ?? schema.anyOf) {
    return (schema.oneOf ?? schema.anyOf ?? [])
      .map((option) => type(option, indent))
      .join(' | ')
  }
  if (Array.isArray(schema.type)) {
    return schema.type
      .map((one) =>
        type(
          {
            ...schema,
            type: one,
          },
          indent
        )
      )
      .join(' | ')
  }

  const lengths = units(schema)

  if (lengths) {
    return [
      'number',
      ...lengths.map((unit) => `\`\${number}${unit}\``),
      ...(schema.pattern?.includes('auto') ? ["'auto'"] : []),
    ].join(' | ')
  }

  switch (schema.type) {
    case 'string':
      return schema.pattern?.startsWith('^#') ? 'Color' : 'string'
    case 'integer':
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'array':
      return `(${type(schema.items ?? {}, indent)})[]`
    case 'object':
      return object(schema, indent)
    default:
      return 'unknown'
  }
}

/**
 * The form of a value, for `style.ts`: `'px'` where a number is pixels, `'name'` where it is
 * the name of one of an enum's, the forms of its fields for what has fields, a list of one form
 * for a list of them, and 0 for what is sent as it is.
 */
function form(field: Schema): unknown {
  const schema = target(present(field))

  if (units(schema)) {
    return 'px'
  }
  if (variants(schema)) {
    return 'name'
  }
  if (schema.type === 'array') {
    const item = form(schema.items ?? {})

    return item ? [item] : 0
  }

  const inside = fields(schema)

  return inside
    ? Object.fromEntries(
        Object.entries(inside).map(([name, inner]) => [
          camel(name),
          form(inner),
        ])
      )
    : 0
}

interface Key {
  about?: string
  form: unknown
  paths: string[]
  type: string
}

const keys: Record<string, Key> = {}

for (const [name, field] of Object.entries(root.properties ?? {})) {
  const inside = fields(target(present(field)))
  const whole = target(present(field)).required

  // What GPUI nests with every field optional is one of its refinements, and is laid flat.
  if (!inside || (whole && !(name in nested))) {
    const key = renamed[name] ?? camel(name)

    keys[key] = {
      about: field.description,
      form: typed[key] === 'Background' ? 0 : form(field),
      paths: [name],
      type: typed[key] ?? type(present(field)),
    }

    continue
  }

  const [each, all] = nested[name] ?? [`${camel(name)}*`, camel(name)]
  const kinds = new Set(
    Object.values(inside).map((inner) => type(present(inner)))
  )

  for (const [inner, schema] of Object.entries(inside)) {
    const path = `${name}.${inner}`
    const key = renamed[path] ?? small(each.replace('*', capital(camel(inner))))

    keys[key] = {
      about: schema.description,
      form: form(schema),
      paths: [path],
      type: typed[key] ?? type(present(schema)),
    }
  }

  // One value for every field, where they all hold the same kind of value.
  if (all && kinds.size === 1) {
    const [first] = Object.values(inside)

    keys[all] = {
      about: `Every \`${name}\` of GPUI's at once.`,
      form: form(first),
      paths: Object.keys(inside).map((inner) => `${name}.${inner}`),
      type: type(present(first)),
    }
  }
}

for (const [key, [kind, paths, about]] of Object.entries(helpers)) {
  keys[key] = {
    about,
    form: kind in defs ? form(defs[kind]) : 0,
    paths,
    type: kind,
  }
}

const sorted = Object.entries(keys).sort(([a], [b]) => a.localeCompare(b))
const types = Object.entries(defs)
  .filter(([name]) => !skipped.has(name))
  // A refinement is laid flat, so nothing names its type.
  .filter(([name]) => !name.includes('Refinement'))
  .map(
    ([name, schema]) =>
      `${comment(schema.description)}export type ${named(`#/$defs/${name}`)} = ${type(schema)}`
  )

writeFileSync(
  new URL('../src/style.gen.ts', import.meta.url),
  `// Generated by \`bun run generate\` from GPUI's own schema of its styles. Do not edit.

import type { Background } from './background'

/** A colour as GPUI reads one: \`#rgb\`, \`#rgba\`, \`#rrggbb\` or \`#rrggbbaa\`. */
export type Color = \`#\${string}\`

${types.join('\n\n')}

/** Every key of a style, each of them optional. */
export interface StyleFields {
${sorted
  .map(
    ([key, { about, type: kind }]) =>
      `${comment(about, '  ')}  ${key}?: ${kind}`
  )
  .join('\n')}
}

/** For each key: the form of its value, then the fields of GPUI's it sets. */
export const fields: Record<string, [form: unknown, ...paths: string[]]> = ${JSON.stringify(
    Object.fromEntries(
      sorted.map(([key, { form: shape, paths }]) => [key, [shape, ...paths]])
    ),
    null,
    2
  )}
`
)
