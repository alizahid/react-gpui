// What an app's `app.json` says, and the app that is made from it for its users to open.
//
// `app.json` is beside the app's `package.json`, and `app.schema.json` says what may be in it.
// ponytail: only macOS is packaged. Windows and Linux each need their own layout and installer.

import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import schema from '../app.schema.json' with { type: 'json' }

const UNSAFE = /[^a-z0-9]+/giu
const EDGES = /^-|-$/gu
const MARKUP = /[&<>]/gu
const FOLDER = /[/:\\]/gu

/** A name a folder and a crate can have, whatever the app's is: `@acme/notes` is `acme-notes`. */
export function slugOf(name: unknown) {
  return (
    String(name ?? '')
      .replace(UNSAFE, '-')
      .replace(EDGES, '') || 'app'
  )
}

export interface Config {
  copyright?: string
  /** Where the icon is, in full: a PNG, for every system that has none of its own. */
  icon?: string
  identifier?: string
  linux: {
    /** A PNG or an SVG. */
    icon?: string
  }
  macos: {
    buildNumber?: string
    category?: string
    /** A PNG, or an `.icon` from Icon Composer. */
    icon?: string
    infoPlist?: Record<string, unknown>
    minimumSystemVersion?: string
  }
  name: string
  scheme: string[]
  /** What the app's data folder is called: the name in `package.json`, made safe for one. */
  slug: string
  version: string
  windows: {
    /** A PNG or an `.ico`. */
    icon?: string
  }
}

/** The app's icon on a system: that system's own, or the one every system has. */
export const iconOf = (app: Config, system: 'linux' | 'macos' | 'windows') =>
  app[system].icon ?? app.icon

// The few keywords of JSON Schema that `app.schema.json` is written in.
interface Schema {
  additionalProperties?: boolean
  items?: Schema
  minLength?: number
  pattern?: string
  properties?: Record<string, Schema>
  type?: string | string[]
}

function kind(value: unknown) {
  if (Array.isArray(value)) {
    return 'array'
  }

  return value === null ? 'null' : typeof value
}

/** What is wrong with `value` by `rule`, if anything is. `at` is where it is in the file. */
export function wrong(
  value: unknown,
  rule: Schema,
  at = 'app.json'
): string | undefined {
  const is = kind(value)

  if (rule.type && ![rule.type].flat().includes(is)) {
    return `${at} must be ${[rule.type].flat().join(' or ')}, not ${is}`
  }

  if (typeof value === 'string') {
    return (rule.pattern && !new RegExp(rule.pattern, 'u').test(value)) ||
      value.length < (rule.minLength ?? 0)
      ? `${at} cannot be ${JSON.stringify(value)}`
      : undefined
  }

  if (Array.isArray(value)) {
    return value
      .map((item, index) => wrong(item, rule.items ?? {}, `${at}[${index}]`))
      .find(Boolean)
  }

  if (is !== 'object' || !rule.properties) {
    return
  }

  for (const [key, inner] of Object.entries(value as object)) {
    const found = rule.properties[key]

    if (!found) {
      return `${at} has no ${key}: it has ${Object.keys(rule.properties).join(', ')}`
    }

    const problem = wrong(inner, found, `${at}.${key}`)

    if (problem) {
      return problem
    }
  }
}

/** The app in `root` as its `app.json` has it, and its `package.json` for what that leaves out. */
export function config(root: string): Config {
  const read = (file: string) =>
    existsSync(join(root, file))
      ? JSON.parse(readFileSync(join(root, file), 'utf8'))
      : {}
  const app = read('app.json')
  const manifest = read('package.json')
  const problem = wrong(app, schema as Schema)

  if (problem) {
    throw new Error(`react-gpui: ${problem}`)
  }

  // Where an icon is, in full. One that is not there is said now, for every system, and not
  // when an app is at last packaged for the one it is for.
  const icon = (path?: string) => {
    const full = path && resolve(root, path)

    if (full && !existsSync(full)) {
      throw new Error(`react-gpui: there is no icon at ${full}`)
    }

    return full
  }

  return {
    copyright: app.copyright,
    icon: icon(app.icon),
    identifier: app.identifier,
    linux: {
      icon: icon(app.linux?.icon),
    },
    macos: {
      ...app.macos,
      icon: icon(app.macos?.icon),
    },
    name: app.name ?? manifest.name ?? 'App',
    scheme: [app.scheme ?? []].flat(),
    slug: slugOf(manifest.name),
    version: app.version ?? manifest.version ?? '1.0.0',
    windows: {
      icon: icon(app.windows?.icon),
    },
  }
}

/** What macOS knows the app's icon by: the name of one made in Icon Composer, without `.icon`. */
const composed = (icon?: string) =>
  icon?.endsWith('.icon') ? basename(icon, '.icon') : undefined

/** A value as a property list has it. */
export function plist(value: unknown): string {
  const text = (raw: string) =>
    raw.replace(MARKUP, (character) => `&#${character.charCodeAt(0)};`)

  if (typeof value === 'string') {
    return `<string>${text(value)}</string>`
  }

  if (typeof value === 'boolean') {
    return value ? '<true/>' : '<false/>'
  }

  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? `<integer>${value}</integer>`
      : `<real>${value}</real>`
  }

  if (Array.isArray(value)) {
    return `<array>${value.map(plist).join('')}</array>`
  }

  return `<dict>${Object.entries(value ?? {})
    .map(([key, inner]) => `<key>${text(key)}</key>${plist(inner)}`)
    .join('')}</dict>`
}

/** The app's `Info.plist`: what macOS reads to know what the app is. */
export function info(app: Config, executable: string) {
  const icon = iconOf(app, 'macos')
  const name = composed(icon)

  return {
    CFBundleDisplayName: app.name,
    CFBundleExecutable: executable,
    CFBundleIdentifier: app.identifier,
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: app.name,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: app.version,
    CFBundleVersion: app.macos.buildNumber ?? app.version,
    NSHighResolutionCapable: true,
    // One from Icon Composer goes by its own name, as what Xcode makes of it does: macOS 26
    // looks it up by `CFBundleIconName`, and an older one opens the file beside it.
    ...(icon && {
      CFBundleIconFile: name ?? 'icon',
    }),
    ...(name && {
      CFBundleIconName: name,
    }),
    ...(app.copyright && {
      NSHumanReadableCopyright: app.copyright,
    }),
    ...(app.macos.category && {
      LSApplicationCategoryType: app.macos.category,
    }),
    ...(app.macos.minimumSystemVersion && {
      LSMinimumSystemVersion: app.macos.minimumSystemVersion,
    }),
    ...(app.scheme.length > 0 && {
      CFBundleURLTypes: [
        {
          CFBundleURLName: app.identifier,
          CFBundleURLSchemes: app.scheme,
        },
      ],
    }),
    ...app.macos.infoPlist,
  }
}

/** Runs a tool that macOS has, and stops with what it said if it fails. */
function tool(name: string, ...rest: string[]) {
  const result = spawnSync(name, rest, {
    encoding: 'utf8',
  })

  if (result.status !== 0) {
    throw new Error(
      `react-gpui: ${name} failed: ${(result.stderr || result.error?.message || result.stdout || '').trim()}`
    )
  }
}

/** The icon a Mac app has, made from one PNG in every size macOS asks for. */
function icns(png: string, to: string) {
  const set = join(mkdtempSync(join(tmpdir(), 'react-gpui-')), 'icon.iconset')

  mkdirSync(set)

  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale)

      tool(
        'sips',
        '-z',
        pixels,
        pixels,
        png,
        '--out',
        join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)
      )
    }
  }

  tool('iconutil', '-c', 'icns', set, '-o', to)
  rmSync(dirname(set), {
    recursive: true,
  })
}

/**
 * Makes the Mac app in `build` beside the app: its host, the bundle in `dist` and what macOS
 * reads about it. It says where the app is.
 */
export function pack(root: string, app: Config, dist: string, host: string) {
  if (process.platform !== 'darwin') {
    throw new Error('react-gpui: only a macOS app can be packaged yet')
  }

  if (!app.identifier) {
    throw new Error(
      'react-gpui: an app needs an identifier to be packaged; give it one in app.json, such as "com.example.notes"'
    )
  }

  // What Finder shows is the folder's name, which cannot have these in it.
  const executable = app.name.replace(FOLDER, '-')
  const out = join(root, 'build', `${executable}.app`)
  const contents = join(out, 'Contents')

  rmSync(out, {
    recursive: true,
    force: true,
  })
  mkdirSync(join(contents, 'MacOS'), {
    recursive: true,
  })
  copyFileSync(host, join(contents, 'MacOS', executable))
  chmodSync(join(contents, 'MacOS', executable), 0o755)
  // The host finds the bundle here when it is opened with nothing to tell it where one is.
  cpSync(dist, join(contents, 'Resources'), {
    recursive: true,
  })
  // The app starts from Hermes bytecode, with nothing to compile first. Its own host makes
  // that of the bundle, so the engine that compiles it is the one that runs it, and the
  // source stays out of the app.
  tool(
    host,
    '--compile',
    join(contents, 'Resources', 'index.js'),
    join(contents, 'Resources', 'index.hbc')
  )
  rmSync(join(contents, 'Resources', 'index.js'))

  const icon = iconOf(app, 'macos')
  const name = composed(icon)

  if (icon && name) {
    // Xcode's own tool makes of it what macOS 26 draws, in `Assets.car`, and an `.icns` for
    // what is older. It says what it wrote in a file that nothing here needs.
    tool(
      'xcrun',
      'actool',
      icon,
      '--compile',
      join(contents, 'Resources'),
      '--app-icon',
      name,
      '--platform',
      'macosx',
      '--minimum-deployment-target',
      app.macos.minimumSystemVersion ?? '11.0',
      '--output-partial-info-plist',
      join(mkdtempSync(join(tmpdir(), 'react-gpui-')), 'Info.plist')
    )
  } else if (icon) {
    icns(icon, join(contents, 'Resources', 'icon.icns'))
  }

  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${plist(info(app, executable))}</plist>
`
  )
  // ponytail: signed by no one, which is enough to open it on the Mac that made it. Another
  // Mac refuses it until it is signed with a Developer ID and notarized by Apple.
  tool('codesign', '--force', '--sign', '-', out)

  return out
}
