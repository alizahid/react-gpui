import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Page not found',
}

export default function NotFound() {
  return (
    <main className="container mx-auto flex flex-col gap-4 p-6">
      <h1>Page not found</h1>

      <p>There is nothing at this address. It may have moved.</p>

      <p>
        <Link href="/docs">Go to the docs</Link>
      </p>
    </main>
  )
}
