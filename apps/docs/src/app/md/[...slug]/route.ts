import { notFound } from 'next/navigation'

import { markdownOf } from '~/lib/markdown'
import { site } from '~/lib/site'
import { hrefOf, pages } from '~/nav'

// Where `proxy.ts` sends who asks for a page in Markdown.

export const dynamic = 'force-static'
export const dynamicParams = false

export const generateStaticParams = () =>
  pages.map(({ slug }) => ({
    slug: (slug || 'index').split('/'),
  }))

export async function GET(
  _: Request,
  { params }: RouteContext<'/md/[...slug]'>
) {
  const slug = (await params).slug.join('/')
  const page = pages.find((other) => (other.slug || 'index') === slug)

  return page
    ? new Response(markdownOf(page), {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          // Search has the HTML page for it.
          Link: `<${site}${hrefOf(page.slug)}>; rel="canonical"`,
          'X-Robots-Tag': 'noindex',
        },
      })
    : notFound()
}
