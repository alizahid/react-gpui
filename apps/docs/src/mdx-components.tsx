import { cn } from 'cn'
import type { MDXComponents } from 'mdx/types'
import Link from 'next/link'
import type { ComponentProps, ReactNode } from 'react'
import { Children, isValidElement } from 'react'
import { Changelog } from './components/changelog'

import { Code } from './components/code'
import { AppJson, Props, Types } from './components/reference'
import { Table } from './components/table'
import { idOf } from './lib/id'

/** What is written in a heading, with what is in its code. */
const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? textOf(child.props.children)
        : String(child)
    )
    .join('')

/** A heading that links to itself, so that its address can be copied. */
function heading(Tag: 'h2' | 'h3') {
  return function Heading({ children }: ComponentProps<'h2'>) {
    const id = idOf(textOf(children))

    return (
      <Tag className="group scroll-mt-4" id={id}>
        {children}{' '}
        <a
          aria-label="Link to this section"
          className="opacity-0 group-hover:opacity-100 focus:opacity-100"
          href={`#${id}`}
        >
          #
        </a>
      </Tag>
    )
  }
}

/** Code in a table of a page is laid out as in the tables of the reference. */
function Cell({ children, ...props }: ComponentProps<'td'>) {
  return (
    <td {...props}>
      {Children.map(children, (child) => {
        const code =
          isValidElement<{ children?: unknown }>(child) && child.type === 'code'
            ? child.props.children
            : undefined

        return typeof code === 'string' ? <Code>{code}</Code> : child
      })}
    </td>
  )
}

// The first line of a quote that is one of GitHub's alerts.
const ALERT = /^\[!(?<kind>NOTE|WARNING)\]\s*/u

const alerts = {
  NOTE: {
    className:
      'border-(--teal-6) bg-(--teal-3) [&>*:first-child]:text-(--teal-11)',
    title: 'Note',
  },
  WARNING: {
    className:
      'border-(--amber-6) bg-(--amber-3) [&>*:first-child]:text-(--amber-11)',
    title: 'Warning',
  },
}

/** Text set apart, written with `>`. `> [!NOTE]` and `> [!WARNING]` say what kind it is. */
function Blockquote({ children }: ComponentProps<'blockquote'>) {
  const [first, ...rest] = Children.toArray(children).filter(
    isValidElement<{ children?: ReactNode }>
  )
  const [opening, ...after] = Children.toArray(first?.props.children)
  const marker = typeof opening === 'string' ? ALERT.exec(opening) : null

  if (!marker) {
    return (
      <blockquote className="border-l-4 border-(--sage-6) bg-(--sage-3) px-4 py-3">
        {children}
      </blockquote>
    )
  }

  const kind = (marker.groups?.kind ?? 'NOTE') as keyof typeof alerts
  const { className, title } = alerts[kind]

  return (
    <blockquote className={cn('space-y-1 border-l-4 px-4 py-3', className)}>
      <strong className="block">{title}</strong>
      <p>
        {String(opening).slice(marker[0].length)}
        {after}
      </p>
      {rest}
    </blockquote>
  )
}

/** What a page in `content` has with nothing to import. */
const components: MDXComponents = {
  a: ({ href = '', ...props }: ComponentProps<'a'>) => (
    <Link href={href} {...props} />
  ),
  blockquote: Blockquote,
  h2: heading('h2'),
  h3: heading('h3'),
  table: Table,
  td: Cell,
  AppJson,
  Changelog,
  Props,
  Types,
}

export const useMDXComponents = () => components
