// The pages as Markdown, for agents: what is in `content`, with the reference written out where
// a page has a component for it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrefOf, nav, pages } from '~/nav'
import { changelog } from './changelog'
import type { Row, System } from './rows'
import { propsOf, settingsOf } from './rows'
import { description, site } from './site'
import { source } from './types'

const ATTRIBUTE = /(?<name>\w+)="(?<value>[^"]*)"/gu
const COMPONENT =
  /^<(?<name>AppJson|Changelog|Props|Types)(?<attributes>[^>]*)\/>$/gmu
const DESCRIPTION = /^export const description = '(?<text>.+)'\n+/u
const LINK = /\]\((?<path>\/[^)#]*)(?<heading>#[^)]+)?\)/gu

/** Where the Markdown of a page is. The site's address is in it, for an agent that has only this. */
export const markdownHrefOf = (slug: string) => `${site}${hrefOf(slug)}.md`

// A list and not a table, as a description can have paragraphs and code in it.
const list = (rows: Row[]) =>
  rows
    .map(({ default: fallback, description: text, name, type }) =>
      `- \`${name}\`: \`${type}\`${fallback ? `, default \`${fallback}\`` : ''}${text ? `\n\n${text}` : ''}`.replaceAll(
        /\n(?=.)/gu,
        '\n  '
      )
    )
    .join('\n')

const written: Record<string, (props: Record<string, string>) => string> = {
  AppJson: ({ of }) => list(settingsOf(of as System | undefined)),
  Changelog: () => changelog(),
  Props: ({ of = '', without }) => list(propsOf(of, without)),
  Types: ({ names = '' }) =>
    `\`\`\`ts\n${names.split(' ').map(source).join('\n\n')}\n\`\`\``,
}

const fileOf = (slug: string) =>
  readFileSync(
    join(process.cwd(), 'src/content', `${slug || 'index'}.mdx`),
    'utf8'
  )

const descriptionOf = (slug: string) =>
  DESCRIPTION.exec(fileOf(slug))?.groups?.text ?? ''

export function markdownOf({ slug, title }: { slug: string; title: string }) {
  const text = fileOf(slug)
    .replace(DESCRIPTION, '')
    .replace(COMPONENT, (...args) => {
      const { attributes, name } = args.at(-1)

      return written[name](
        Object.fromEntries(
          [...attributes.matchAll(ATTRIBUTE)].map(({ groups }) => [
            groups.name,
            groups.value,
          ])
        )
      )
    })
    .replace(LINK, (...args) => {
      const { heading = '', path } = args.at(-1)

      const end = path.startsWith('/docs') ? '.md' : ''

      return `](${site}${path}${end}${heading})`
    })

  return `# ${title}\n\n${descriptionOf(slug)}\n\n${text}`
}

/** `llms.txt`, as llmstxt.org has it: what there is to read, and where. */
export const index = () => `# react-gpui

> ${description} Components, hooks and state are React's. They are drawn by GPUI in native windows, with no browser, no DOM and no React Native.

Every page is Markdown with \`.md\` after its address, or at its own address with an \`Accept: text/markdown\` header. All of them in one file: ${site}/llms-full.txt

${nav
  .map(
    (section) =>
      `## ${section.title}\n\n${section.pages
        .map(
          ({ slug, title }) =>
            `- [${title}](${markdownHrefOf(slug)}): ${descriptionOf(slug)}`
        )
        .join('\n')}`
  )
  .join('\n\n')}
`

export const everything = () => pages.map(markdownOf).join('\n---\n\n')
