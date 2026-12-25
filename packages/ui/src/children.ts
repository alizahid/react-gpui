import type { ReactElement, ReactNode } from 'react'
import { Children, cloneElement, Fragment, isValidElement } from 'react'

/** Whether a child is this part. */
export const isPart = <Props>(
  child: ReactNode,
  part: (props: Props) => ReactNode
): child is ReactElement<Props> => isValidElement(child) && child.type === part

/**
 * The children, with those of a fragment in its place. Each has the key of the fragment too, so
 * that it is still itself when something before that comes or goes.
 */
export const flat = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((child) =>
    isPart<{ children?: ReactNode }>(child, Fragment as never)
      ? flat(child.props.children).map((inner) =>
          isValidElement(inner)
            ? cloneElement(inner, { key: `${child.key}${inner.key}` })
            : inner
        )
      : child
  )

/** Those of the children that are this part. */
export const partsOf = <Props>(
  children: readonly ReactNode[],
  part: (props: Props) => ReactNode
): ReactElement<Props>[] =>
  children.filter((child): child is ReactElement<Props> => isPart(child, part))

/** Those of the children that are rendered, each with a key. */
export const elementsOf = (children: ReactNode): ReactElement[] =>
  flat(children).filter((child) => isValidElement(child))
