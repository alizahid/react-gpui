import { Nav } from '~/components/nav'

export default function Layout({ children }: LayoutProps<'/docs'>) {
  return (
    <div className="mx-auto flex max-w-6xl md:pl-60">
      {/* Fixed and not sticky, so that the page bouncing past its ends leaves it where it is. */}
      <Nav />

      <main className="flex min-w-0 flex-1 flex-col gap-4 p-6">{children}</main>
    </div>
  )
}
