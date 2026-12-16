import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ComponentType } from 'react'

import { markdownHrefOf } from '~/lib/markdown'
import { hrefOf, pages } from '~/nav'

/** The page at an address: what `nav` says of it, and what its file in `content` has. */
async function read({ params }: PageProps<'/docs/[[...slug]]'>) {
  const slug = (await params).slug?.join('/') ?? ''
  const index = pages.findIndex((page) => page.slug === slug)

  if (index < 0) {
    notFound()
  }

  const content: {
    default: ComponentType
    description: string
  } = await import(`~/content/${slug || 'index'}.mdx`)

  return {
    Content: content.default,
    description: content.description,
    next: pages[index + 1],
    previous: pages[index - 1],
    slug,
    title: pages[index].title,
  }
}

export const dynamicParams = false

export const generateStaticParams = () =>
  pages.map(({ slug }) => ({
    slug: slug ? slug.split('/') : [],
  }))

export async function generateMetadata(
  props: PageProps<'/docs/[[...slug]]'>
): Promise<Metadata> {
  const { description, slug, title } = await read(props)

  return {
    alternates: {
      canonical: hrefOf(slug),
      types: {
        'text/markdown': markdownHrefOf(slug),
      },
    },
    description,
    // The first page is the site's, so it has the site's name alone.
    title: slug
      ? title
      : {
          absolute: 'react-gpui',
        },
  }
}

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const { Content, description, next, previous, slug, title } =
    await read(props)

  return (
    <>
      <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-between md:gap-4">
        <h1>{title}</h1>

        <a className="self-start text-sm" href={`${hrefOf(slug)}.md`}>
          View as Markdown
        </a>
      </div>

      <p>{description}</p>

      <Content />

      <footer className="mt-8 mb-12 flex flex-col justify-between gap-4 md:mb-0 md:flex-row">
        {previous ? (
          <Link
            className="flex items-center leading-tight ring-offset-4"
            href={hrefOf(previous.slug)}
          >
            <svg className="size-5 shrink-0" viewBox="0 0 15 15">
              <title>Previous</title>

              <path
                clipRule="evenodd"
                d="M8.84182 3.13514C9.04327 3.32401 9.05348 3.64042 8.86462 3.84188L5.43521 7.49991L8.86462 11.1579C9.05348 11.3594 9.04327 11.6758 8.84182 11.8647C8.64036 12.0535 8.32394 12.0433 8.13508 11.8419L4.38508 7.84188C4.20477 7.64955 4.20477 7.35027 4.38508 7.15794L8.13508 3.15794C8.32394 2.95648 8.64036 2.94628 8.84182 3.13514Z"
                fill="currentColor"
                fillRule="evenodd"
              />
            </svg>

            <span>{previous.title}</span>
          </Link>
        ) : (
          <span />
        )}

        {next ? (
          <Link
            className="flex items-center justify-end leading-tight ring-offset-4"
            href={hrefOf(next.slug)}
          >
            <span>{next.title}</span>

            <svg className="size-5 shrink-0" viewBox="0 0 15 15">
              <title>Next</title>

              <path
                clipRule="evenodd"
                d="M6.1584 3.13508C6.35985 2.94621 6.67627 2.95642 6.86514 3.15788L10.6151 7.15788C10.7954 7.3502 10.7954 7.64949 10.6151 7.84182L6.86514 11.8418C6.67627 12.0433 6.35985 12.0535 6.1584 11.8646C5.95694 11.6757 5.94673 11.3593 6.1356 11.1579L9.565 7.49985L6.1356 3.84182C5.94673 3.64036 5.95694 3.32394 6.1584 3.13508Z"
                fill="currentColor"
                fillRule="evenodd"
              />
            </svg>
          </Link>
        ) : null}
      </footer>
    </>
  )
}
