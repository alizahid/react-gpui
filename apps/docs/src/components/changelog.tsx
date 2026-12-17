import { changelog } from '~/lib/changelog'
import { Markdown } from './markdown'

// `contents`, so that the page still spaces what is inside as its own.
export const Changelog = () => (
  <div className="contents [&_a[href*='/commit/']]:font-mono [&_h3]:tabular-nums">
    <Markdown>{changelog()}</Markdown>
  </div>
)
