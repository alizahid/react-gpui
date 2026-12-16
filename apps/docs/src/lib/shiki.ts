import type { RehypeShikiOptions } from '@shikijs/rehype'

/** How code is coloured, in the pages and in what is read from the code. */
export const shiki = {
  // The languages the pages have code in. One that is not here is left plain, which
  // `check.ts` looks for.
  langs: ['bash', 'json', 'md', 'rust', 'toml', 'ts', 'tsx'],
  theme: 'github-dark-high-contrast',
} satisfies RehypeShikiOptions
