import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { site } from '~/lib/site'
import { hrefOf, pages } from '~/nav'

const END = /\.md$/u

const missing = `# Page not found

There is no page at this address. Every page is listed in [llms.txt](${site}/llms.txt), and all of them are in one file in [llms-full.txt](${site}/llms-full.txt).
`

/**
 * Gives an agent Markdown: at a page's address with `.md` after it, or at the address itself to
 * one that says `Accept: text/markdown`, which a browser never does. Where there is no page, what
 * it gets is a 404 in Markdown. Everyone else gets HTML, and is told where the Markdown is.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const path = pathname.replace(END, '')
  const page = pages.find(({ slug }) => hrefOf(slug) === path)

  if (
    path === pathname &&
    !request.headers.get('accept')?.includes('text/markdown')
  ) {
    const response = NextResponse.next()

    if (page) {
      response.headers.set(
        'Link',
        `<${path}.md>; rel="alternate"; type="text/markdown"`
      )
    }

    return response
  }

  if (!page) {
    return new NextResponse(missing, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
        'X-Robots-Tag': 'noindex',
      },
      status: 404,
    })
  }

  const response = NextResponse.rewrite(
    new URL(`/md/${page.slug || 'index'}`, request.url)
  )

  response.headers.append('Vary', 'Accept')

  return response
}

export const config = {
  // An address with a dot in it is a file, but for the Markdown of a page.
  matcher: ['/((?!_next|_vercel|opengraph-image|.*\\..*).*)', '/(.*)\\.md'],
}
