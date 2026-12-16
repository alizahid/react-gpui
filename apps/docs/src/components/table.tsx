import type { ComponentProps } from 'react'

/** A table that scrolls sideways where it is wider than the page. */
export function Table(props: ComponentProps<'table'>) {
  return (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  )
}
