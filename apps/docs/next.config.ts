import createMDX from '@next/mdx'
import type { NextConfig } from 'next'

import { shiki } from './src/lib/shiki'
import { site } from './src/lib/site'

const withMdx = createMDX({
  options: {
    // By name, as Turbopack takes no functions here.
    rehypePlugins: [['@shikijs/rehype', shiki]],
    remarkPlugins: ['remark-gfm'],
  },
})

const config: NextConfig = {
  // Written into the build, as `proxy.ts` would otherwise read it where the server runs.
  env: {
    SITE_URL: site,
  },
  pageExtensions: ['ts', 'tsx', 'mdx'],
  redirects: () => [
    {
      destination: '/docs',
      permanent: false,
      source: '/',
    },
    // A page that has moved.
    {
      destination: '/docs/apis/app',
      permanent: true,
      source: '/docs/reference/app',
    },
    // A page that has moved.
    {
      destination: '/docs/apis/render',
      permanent: true,
      source: '/docs/reference/functions',
    },
    // A page that has moved.
    {
      destination: '/docs/hooks/use-app-state',
      permanent: true,
      source: '/docs/reference/hooks',
    },
    // A page that has moved.
    {
      destination: '/docs/ui/text-field',
      permanent: true,
      source: '/docs/components/text-box',
    },
  ],
  // The reference is read from react-gpui's source with it.
  serverExternalPackages: ['typescript'],
  turbopack: {
    rules: {
      '*.css': {
        as: '*.css',
        loaders: ['@tailwindcss/turbopack'],
      },
    },
  },
  agentRules: false,
}

export default withMdx(config)
