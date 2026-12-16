'use client'

import { cn } from 'cn'
import Link from 'next/link'
import { useState } from 'react'
import { hrefOf, nav } from '~/nav'
import { MenuButton } from './menu-button'

export function Nav() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <nav
        className={cn(
          'fixed inset-0 flex flex-col gap-8 overflow-y-auto bg-white p-6 pb-20 transition-transform',
          'md:static md:w-48 md:translate-0 md:overflow-y-visible md:p-0 md:transition-none',
          !open && '-translate-x-full'
        )}
      >
        <h1 className="font-mono text-xl font-bold">react-gpui</h1>

        {nav.map(({ pages, title }) => (
          <section className="flex flex-col gap-1 text-pretty" key={title}>
            <h2 className="font-mono font-bold">{title}</h2>

            {pages.map((page) => (
              <Link
                className="rounded-md text-sm hover:text-sky-600"
                href={hrefOf(page.slug)}
                key={page.slug}
              >
                {page.title}
              </Link>
            ))}
          </section>
        ))}
      </nav>

      <MenuButton
        className="fixed right-4 bottom-4 size-10 rounded-full bg-black text-white md:hidden"
        classNameIcon="size-5"
        onClick={() => {
          setOpen((previous) => !previous)
        }}
        open={open}
      />
    </>
  )
}
