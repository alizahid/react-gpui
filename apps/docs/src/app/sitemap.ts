import type { MetadataRoute } from 'next'

import { site } from '~/lib/site'
import { hrefOf, pages } from '~/nav'

export default function sitemap(): MetadataRoute.Sitemap {
  return pages.map(({ slug }) => ({
    url: `${site}${hrefOf(slug)}`,
  }))
}
