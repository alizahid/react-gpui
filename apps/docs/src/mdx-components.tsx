import type { MDXComponents } from 'mdx/types'
import Link from 'next/link'
import type { ComponentProps } from 'react'

import { AppJson, Props, Types } from './components/reference'
import { Table } from './components/table'

const NOT_IN_ID = /[^a-z0-9 -]/gu

/** What a link to a heading names. */
const idOf = (children: unknown) =>
  String(children).toLowerCase().replace(NOT_IN_ID, '').replaceAll(' ', '-')

/** What a page in `content` has with nothing to import. */
const components: MDXComponents = {
  a: ({ href = '', ...props }: ComponentProps<'a'>) => (
    <Link href={href} {...props} />
  ),
  h2: (props) => <h2 id={idOf(props.children)} {...props} />,
  h3: (props) => <h3 id={idOf(props.children)} {...props} />,
  table: Table,
  AppJson,
  Props,
  Types,
}

export const useMDXComponents = () => components
