import '~/styles/main.css'

import { Analytics } from '@vercel/analytics/next'
import { cn } from 'cn'
import type { Metadata } from 'next'
import { mono, sans } from '~/assets/fonts'
import { description, site } from '~/lib/site'

export const metadata: Metadata = {
  description,
  metadataBase: new URL(site),
  // A page takes these as they are, with its own title and description. One that has an
  // `openGraph` of its own loses them all, `opengraph-image.tsx` too.
  openGraph: {
    siteName: 'react-gpui',
    type: 'website',
    url: './',
  },
  title: {
    default: 'react-gpui',
    template: '%s – react-gpui',
  },
  twitter: {
    card: 'summary_large_image',
  },
}

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html className={cn(sans.variable, mono.variable)} lang="en">
      <body>
        {children}

        <Analytics />
      </body>
    </html>
  )
}
