// What the site says is there: every page in the navigation has its text and the other way
// round, every link goes to a page and a heading, and every sample compiles against react-gpui
// as an app would.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, sep } from 'node:path'

import { NextRequest } from 'next/server'

import { changelog } from './src/lib/changelog'
import { format } from './src/lib/format'
import { everything } from './src/lib/markdown'
import { shiki } from './src/lib/shiki'
import { hrefOf, pages } from './src/nav'
import { proxy } from './src/proxy'

const CODE = /^```(?<language>\w*)\n(?<code>[\s\S]*?)^```$/gmu
const HEADING = /^#{2,} (?<text>.+)$/gmu
const LINK = /\]\((?<path>\/[^)#]*)?(?:#(?<heading>[^)]+))?\)/gu
const NOT_IN_ID = /[^a-z0-9 -]/gu

const content = join(import.meta.dirname, 'src/content')
const texts = new Map(
  readdirSync(content, {
    recursive: true,
  })
    .map(String)
    .filter((file) => file.endsWith('.mdx'))
    .map((file) => {
      const name = file.replace('.mdx', '').replaceAll(sep, '/')

      return [
        hrefOf(name === 'index' ? '' : name),
        readFileSync(join(content, file), 'utf8'),
      ]
    })
)

assert.deepEqual(
  [...texts.keys()].sort(),
  pages.map(({ slug }) => hrefOf(slug)).sort()
)

// No entry has a bare commit, and no heading says "Changes".
assert.doesNotMatch(
  changelog(),
  / Changes$|^- [0-9a-f]{7}|dependencies \[[0-9a-f]|commit\/[0-9a-f]+\):/mu
)

// A sample in a doc comment opens on a line of its own: code on that line is read as the name
// of its language, and the box it makes on the site is empty.
const sources = join(import.meta.dirname, '../../packages/core/src')

for (const file of readdirSync(sources)) {
  if (file.endsWith('.ts') || file.endsWith('.tsx')) {
    assert.doesNotMatch(
      readFileSync(join(sources, file), 'utf8'),
      /^\s*\*\s*```\w+[ \t]+\S/mu,
      `${file} has a sample on the line that opens it`
    )
  }
}

/** As `src/mdx-components.tsx` makes a heading's id. */
const idOf = (heading: string) =>
  heading.toLowerCase().replace(NOT_IN_ID, '').replaceAll(' ', '-')

for (const [page, text] of texts) {
  // The changelog is left without one.
  if (page !== '/docs/changelog') {
    assert.match(text, /^export const description = '.+'$/mu, page)
  }

  for (const { groups } of text.replace(CODE, '').matchAll(LINK)) {
    const to = groups?.path ?? page

    // Not a page: something the site makes, such as `llms.txt`.
    if (existsSync(join(import.meta.dirname, 'src/app', to, 'route.ts'))) {
      continue
    }

    const found = texts.get(to)

    assert.ok(found, `${page} links to ${to}, which is not a page`)

    if (groups?.heading) {
      const ids = [...found.replace(CODE, '').matchAll(HEADING)].map((match) =>
        idOf(match.groups?.text ?? '')
      )

      assert.ok(
        ids.includes(groups.heading),
        `${page} links to #${groups.heading}, which ${to} does not have`
      )
    }
  }
}

// Each table finds the type it is of.
assert.ok(everything())

// How a type is laid out in a table.
for (const [written, shown] of [
  ["'a' | 'b'", "| 'a'\n| 'b'"],
  [
    '() => Promise<string | undefined>',
    '() => Promise<\n  | string\n  | undefined\n>',
  ],
  [
    '(event: ImageErrorEvent, app: Application) => void',
    '(\n  event: ImageErrorEvent,\n  app: Application\n) => void',
  ],
  ['{ x?: number; y?: number; }', '{\n  x?: number\n  y?: number\n}'],
  ["{ type: 'a' | 'b'; }", "{\n  type:\n    | 'a'\n    | 'b'\n}"],
  ["(to: 'a' | 'b') => void", "(\n  to:\n    | 'a'\n    | 'b'\n) => void"],
  ['(string | number)[]', '(\n  | string\n  | number\n)[]'],
  ['(a: string, b: number) => void', '(a: string, b: number) => void'],
  ["{ type: 'click'; }", "{\n  type: 'click'\n}"],
  ["{ line: number } | 'auto'", "| { line: number }\n| 'auto'"],
  ['{ at: [ Color, number ]; }', '{\n  at: [\n    Color,\n    number\n  ]\n}'],
  [
    '{ [K in keyof StyleFields]?: Conditional<StyleFields[K]>; }',
    '{\n  [K in keyof StyleFields]?:\n    Conditional<StyleFields[K]>\n}',
  ],
]) {
  assert.equal(format(written), shown)
}

// Who gets Markdown, and who gets HTML.
const ask = (path: string, accept: string) => {
  const { headers, status } = proxy(
    new NextRequest(`http://localhost${path}`, {
      headers: {
        accept,
      },
    })
  )

  return [
    status,
    headers.get('x-middleware-rewrite')?.replace('http://localhost', '') ??
      headers.get('content-type'),
  ]
}
const browser = 'text/html,application/xhtml+xml,*/*;q=0.8'

assert.deepEqual(ask('/docs', browser), [200, null])
assert.deepEqual(ask('/docs/nope', browser), [200, null])
assert.deepEqual(ask('/docs.md', browser), [200, '/md/index'])
assert.deepEqual(ask('/docs', 'text/markdown, text/html'), [200, '/md/index'])
assert.deepEqual(ask('/docs/components/list', 'text/markdown'), [
  200,
  '/md/components/list',
])

for (const [path, accept] of [
  ['/docs/nope.md', browser],
  ['/nope', 'text/markdown'],
] as const) {
  assert.deepEqual(ask(path, accept), [404, 'text/markdown; charset=utf-8'])
}

// In here and not in a temporary folder, so that a sample finds the packages it imports.
const samples = join(import.meta.dirname, '.samples')

rmSync(samples, {
  force: true,
  recursive: true,
})
mkdirSync(samples)

let count = 0

for (const [page, text] of texts) {
  for (const { groups } of text.matchAll(CODE)) {
    const { code = '', language = '' } = groups ?? {}

    assert.ok(
      !language || shiki.langs.some((name) => name === language),
      `${page} has code in ${language}, which src/lib/shiki.ts does not list`
    )

    if (language !== 'ts' && language !== 'tsx') {
      continue
    }

    count += 1

    // A sample that imports nothing is elements alone, or a few lines that need no import.
    const whole =
      code.startsWith('<') && !code.includes('import ')
        ? `import { Alert, Anchored, Image, linearColorStop, linearGradient, Svg, Text, View, Window } from '@react-gpui/core'\n\nexport const sample = (\n<>\n${code}</>\n)\n`
        : `${code}\nexport {}\n`

    // Other samples of the libraries guide import this one.
    if (code.includes('export const strings')) {
      writeFileSync(join(samples, 'strings.ts'), code)
    }

    writeFileSync(
      join(
        samples,
        `${page.slice(1).replaceAll('/', '-')}-${count}.${language}`
      ),
      whole
    )
  }
}

writeFileSync(
  join(samples, 'globals.d.ts'),
  '/// <reference types="@react-gpui/crypto/globals" />\n/// <reference types="@react-gpui/networking/globals" />\n// The module that the guide to native modules makes.\ndeclare module \'hello\' {\n  export const greet: (name: string) => string\n}\n'
)
writeFileSync(
  join(samples, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      jsx: 'react-jsx',
      lib: ['ES2023'],
      module: 'ESNext',
      moduleResolution: 'Bundler',
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: 'ES2022',
      types: [],
    },
  })
)

const { status, stdout } = spawnSync('bunx', ['tsc', '-p', samples], {
  encoding: 'utf8',
})

assert.equal(status, 0, stdout)
rmSync(samples, {
  recursive: true,
})
console.log(
  `docs: ${texts.size} pages, their links and ${count} samples are right`
)
