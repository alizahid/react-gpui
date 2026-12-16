import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const TITLE = /^# Changelog\s*/u

/** `changelog.md`, which release-it writes on each release, without its title. */
export const changelog = () =>
  readFileSync(join(process.cwd(), '../../changelog.md'), 'utf8')
    .replace(TITLE, '')
    .trim() || 'Nothing has been released yet.'
