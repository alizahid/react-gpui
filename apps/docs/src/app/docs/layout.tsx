import type { ReactNode } from 'react'

import { Nav } from '~/components/nav'

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-5xl gap-12 p-6 md:p-8">
      <Nav />

      <main className="flex min-w-0 flex-1 flex-col gap-4">{children}</main>
    </div>
  )
}
