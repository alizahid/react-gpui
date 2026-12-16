import { changelog } from '~/lib/changelog'
import { Markdown } from './markdown'

export const Changelog = () => <Markdown>{changelog()}</Markdown>
