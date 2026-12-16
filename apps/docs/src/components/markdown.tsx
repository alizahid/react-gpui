import { evaluate } from '@mdx-js/mdx'
import rehypeShiki from '@shikijs/rehype'
import * as runtime from 'react/jsx-runtime'

import { shiki } from '~/lib/shiki'

/** Markdown that is not in a file: the comment on a prop, or what a schema says of a setting. */
export async function Markdown({ children }: { children: string }) {
  const { default: Content } = await evaluate(children, {
    ...runtime,
    format: 'md',
    rehypePlugins: [[rehypeShiki, shiki]],
  })

  return <Content />
}
