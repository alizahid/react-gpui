'use client'

import { cn } from 'cn'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { hrefOf, nav } from '~/nav'
import { MenuButton } from './menu-button'

export function Nav() {
  const path = usePathname()

  const [open, setOpen] = useState(false)

  return (
    <>
      <nav
        className={cn(
          'fixed inset-0 z-100 flex h-screen flex-col gap-8 overflow-y-auto overscroll-contain bg-white p-6 pb-18 duration-150',
          'md:right-auto md:left-[max(0px,50%-36rem)] md:w-60 md:translate-0 md:pb-6 md:opacity-100 md:transition-none',
          // It fades as it slides, so that a window made narrow does not show it leaving.
          !open && '-translate-x-full opacity-0'
        )}
      >
        <h1 className="font-mono text-xl font-bold">react-gpui</h1>

        {nav.map(({ pages, title }) => (
          <section className="flex flex-col gap-1 text-pretty" key={title}>
            <h2 className="font-bold">{title}</h2>

            {pages.map((page) => (
              <Link
                className={cn(
                  'text-sm ring-(--teal-8) ring-offset-1 outline-none hover:text-(--teal-11) focus-visible:ring-2',
                  hrefOf(page.slug) === path && 'text-(--teal-11)'
                )}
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
        className="fixed right-4 bottom-4 z-101 size-10 rounded-full bg-black text-white md:hidden"
        classNameIcon="size-5"
        onClick={() => {
          setOpen((previous) => !previous)
        }}
        open={open}
      />
    </>
  )
}
