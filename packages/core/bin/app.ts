// What an app's `app.json` says, and the app that is made from it for its users to open.
//
// `app.json` is beside the app's `package.json`, and `app.schema.json` says what may be in it.
// ponytail: an app is packaged for the system it is packaged on. Windows needs an installer:
// its app is a folder, and a zip of it. Linux has a package for Debian and Ubuntu, and none of
// the others: no AppImage, Flatpak or RPM.
//
// A Mac app is signed with the Developer ID Application certificate in the keychain, or the one
// that `APPLE_SIGNING_IDENTITY` names where there are several. Asked to, it is also notarized by
// Apple, with the credentials that `xcrun notarytool store-credentials` saved in the keychain
// under the name in `APPLE_KEYCHAIN_PROFILE`, and left as an app, a zip of it and a disk image.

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
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { which } from 'bun'
import schema from '../app.schema.json' with { type: 'json' }

const UNSAFE = /[^a-z0-9]+/giu
const EDGES = /^-|-$/gu
const MARKUP = /[&<>]/gu
const FOLDER = /[/:\\]/gu
const DEVELOPER =
  /^\s*\d+\) (?<hash>[0-9A-F]{40}) "(?<name>Developer ID Application: .+)"$/gmu
const ACCEPTED = /^\s*status: Accepted$/mu

const PUBLIC = 'PUBLIC_'

/**
 * The `PUBLIC_` variables of the app in `root`, as what the bundler puts in place of each
 * `process.env.PUBLIC_NAME`. They are in the files Vite reads, the later over the earlier:
 * `.env`, `.env.<mode>`, `.env.local` and `.env.<mode>.local`. One set in `env` wins over all.
 *
 * Call this once, and what it returns for every bundle, which reads the files as they are then.
 */
// ponytail: Bun loads `.env` files into `env` itself, the development ones whatever is being
// built, so a value there that a file has too is taken to be the file's. A `$NAME` that Bun
// expands is not told apart, and neither is a shell's value that is the same as a file's.
export function publicEnv(
  root: string,
  env: Record<string, string | undefined> = process.env
) {
  const read = (file: string) =>
    existsSync(join(root, file))
      ? parseEnv(readFileSync(join(root, file), 'utf8'))
      : {}
  const every = ['', '.development', '.production', '.test'].flatMap((mode) => [
    read(`.env${mode}`),
    read(`.env${mode}.local`),
  ])
  const shell = Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !every.some((file) => file[name] === value)
    )
  )

  return (mode: 'production' | 'development') =>
    Object.fromEntries(
      Object.entries({
        ...read('.env'),
        ...read(`.env.${mode}`),
        ...read('.env.local'),
        ...read(`.env.${mode}.local`),
        ...shell,
      })
        .filter(([name]) => name.startsWith(PUBLIC))
        .map(([name, value]) => [`process.env.${name}`, JSON.stringify(value)])
    )
}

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
    /** What the app is signed as entitled to. */
    entitlements?: Record<string, unknown>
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

/** Runs a tool that macOS has, and stops with what it said if it fails. Gives what it printed. */
function tool(name: string, ...rest: string[]) {
  const result = spawnSync(name, rest, {
    encoding: 'utf8',
  })

  if (result.status !== 0) {
    throw new Error(
      `react-gpui: ${name} failed: ${(result.stderr || result.error?.message || result.stdout || '').trim()}`
    )
  }

  return result.stdout
}

/** What a Mac app is signed with, and the credentials Apple notarizes it for. */
export interface Signer {
  /** What `codesign` is told to sign with. Without one, the app is signed by no one. */
  identity?: string
  /** What the certificate is called, for what is printed. */
  name?: string
  /** The name the credentials are saved in the keychain under, where the app is notarized. */
  profile?: string
}

/**
 * Who signs a Mac app: the Developer ID Application certificate in the keychain, or the one
 * `APPLE_SIGNING_IDENTITY` names. `listing` is what `security find-identity` printed. An app
 * that is to be notarized needs a certificate, and the credentials to send it to Apple with.
 */
export function signer(
  notarize: boolean,
  env: Record<string, string | undefined> = process.env,
  listing = process.platform === 'darwin'
    ? tool('security', 'find-identity', '-v', '-p', 'codesigning')
    : ''
): Signer {
  // A certificate that is in two keychains is listed twice.
  const found = new Map(
    [...listing.matchAll(DEVELOPER)].map(({ groups }) => [
      groups?.hash,
      groups?.name,
    ])
  )
  const named = env.APPLE_SIGNING_IDENTITY

  if (!named && found.size > 1) {
    throw new Error(
      `react-gpui: the keychain has ${found.size} Developer ID Application certificates; name the one to sign with in APPLE_SIGNING_IDENTITY`
    )
  }

  const [identity, name] = named ? [named, named] : ([...found].at(0) ?? [])

  if (notarize && !identity) {
    throw new Error(
      'react-gpui: an app is notarized once it is signed, and the keychain has no Developer ID Application certificate to sign it with'
    )
  }

  if (notarize && !env.APPLE_KEYCHAIN_PROFILE) {
    throw new Error(
      'react-gpui: to notarize an app, save your credentials once with `xcrun notarytool store-credentials <name>`, and give that name in APPLE_KEYCHAIN_PROFILE'
    )
  }

  return {
    identity,
    name,
    profile: notarize ? env.APPLE_KEYCHAIN_PROFILE : undefined,
  }
}

/** A property list as a file has it. */
export const document = (value: unknown) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${plist(value)}</plist>
`

/**
 * Signs an app or a disk image: with an identity, and the hardened runtime that Apple
 * notarizes only with, or by no one. `entitlements` is what an app is entitled to under it.
 */
function sign(
  path: string,
  identity?: string,
  entitlements?: Record<string, unknown>
) {
  const file = join(
    mkdtempSync(join(tmpdir(), 'react-gpui-')),
    'entitlements.plist'
  )

  if (entitlements) {
    writeFileSync(file, document(entitlements))
  }

  tool(
    'codesign',
    '--force',
    ...(identity ? ['--options', 'runtime', '--timestamp'] : []),
    ...(entitlements ? ['--entitlements', file] : []),
    '--sign',
    identity ?? '-',
    path
  )
}

/** Has Apple notarize an archive, which takes a few minutes, and stops if it refuses it. */
function submit(archive: string, profile: string) {
  console.log(
    `react-gpui: Apple is notarizing ${basename(archive)}, which takes a few minutes`
  )

  const said = tool(
    'xcrun',
    'notarytool',
    'submit',
    archive,
    '--keychain-profile',
    profile,
    '--wait'
  )

  // It says so and still ends well when Apple refuses what it was sent.
  if (!ACCEPTED.test(said)) {
    throw new Error(
      `react-gpui: Apple did not notarize ${basename(archive)}:\n${said.trim()}\nSee why with \`xcrun notarytool log <id> --keychain-profile ${profile}\``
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
 * Puts the bundle in `dist` at `to`, where the host finds it when it is opened with nothing to
 * tell it where one is. The app starts from Hermes bytecode, with nothing to compile first.
 * Its own host makes that of the bundle, so the engine that compiles it is the one that runs
 * it, and the source stays out of the app.
 */
function bundled(dist: string, host: string, to: string) {
  cpSync(dist, to, {
    recursive: true,
  })
  tool(host, '--compile', join(to, 'index.js'), join(to, 'index.hbc'))
  rmSync(join(to, 'index.js'))
}

/**
 * A Windows program as one that opens no console window beside its own, which a host does
 * while an app is developed, to print to. The two differ in one number in the program's
 * header, at the same place for every program.
 */
export function windowed(program: Buffer) {
  if (program.toString('latin1', 0, 2) !== 'MZ') {
    throw new Error('react-gpui: the host is not a Windows program')
  }

  program.writeUInt16LE(2, program.readUInt32LE(0x3c) + 0x5c)

  return program
}

/**
 * Makes the Windows app in `build` beside the app: a folder with the program and, in
 * `resources`, the bundle in `dist`, and a zip of the folder to hand out. The program has the
 * app's icon in it, which its own host puts there. It says where each thing it made is.
 */
// ponytail: signed by no one, so Windows warns whoever downloads it. It also says nothing of
// itself but its icon: no version or company in what Explorer shows of the program.
function windows(root: string, app: Config, dist: string, host: string) {
  const executable = app.name.replace(FOLDER, '-')
  const out = join(root, 'build', executable)
  const program = join(out, `${executable}.exe`)
  const zip = `${out}.zip`
  const icon = iconOf(app, 'windows')

  rmSync(out, {
    recursive: true,
    force: true,
  })
  rmSync(zip, {
    force: true,
  })
  mkdirSync(out, {
    recursive: true,
  })
  writeFileSync(program, windowed(readFileSync(host)))
  bundled(dist, host, join(out, 'resources'))

  if (icon) {
    tool(host, '--icon', icon, program)
  }

  // The `tar` that Windows has makes a zip of what is named one.
  tool(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
    '-a',
    '-cf',
    zip,
    '-C',
    dirname(out),
    executable
  )

  return [out, zip]
}

/**
 * What a Linux desktop reads to list an app among its others and to give its windows their
 * icon: the app is known by its slug, which its host gives each window as the app it is of.
 */
export const desktop = (app: Config, program: string, icon?: string) =>
  [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${app.name}`,
    `Exec=${program}`,
    ...(icon ? [`Icon=${icon}`] : []),
    `StartupWMClass=${app.slug}`,
    'Terminal=false',
    '',
  ].join('\n')

/**
 * Makes the Linux app in `build` beside the app: a folder with the program and, in
 * `resources`, the bundle in `dist`, and a `.tar.gz` of the folder to hand out. Where there
 * is `dpkg-deb`, a `.deb` too, which installs the app in `/opt` with its place among the
 * desktop's apps and its icon. It says where each thing it made is.
 */
// ponytail: the `.deb` names none of the system's libraries the host needs, which a desktop
// has; a bare system may not. It registers no URL scheme, and its icon goes in `pixmaps` at
// the size it is, where a theme would have it at every size.
function linux(root: string, app: Config, dist: string, host: string) {
  const name = app.slug.toLowerCase()
  const out = join(root, 'build', name)
  const archive = `${out}.tar.gz`
  const made = [out, archive]

  rmSync(out, {
    recursive: true,
    force: true,
  })
  mkdirSync(out, {
    recursive: true,
  })
  copyFileSync(host, join(out, name))
  chmodSync(join(out, name), 0o755)
  bundled(dist, host, join(out, 'resources'))
  tool('tar', '-czf', archive, '-C', dirname(out), name)

  if (which('dpkg-deb')) {
    const stage = mkdtempSync(join(tmpdir(), 'react-gpui-'))
    const icon = iconOf(app, 'linux')
    const deb = `${out}.deb`

    // A folder made to work in is its maker's alone, and this one is the system's top folder
    // as the package has it.
    chmodSync(stage, 0o755)

    for (const folder of ['DEBIAN', 'opt', 'usr/share/applications']) {
      mkdirSync(join(stage, folder), {
        recursive: true,
      })
    }

    cpSync(out, join(stage, 'opt', name), {
      recursive: true,
    })

    if (icon) {
      mkdirSync(join(stage, 'usr/share/pixmaps'))
      const to = join(stage, 'usr/share/pixmaps', `${name}${extname(icon)}`)

      copyFileSync(icon, to)
      chmodSync(to, 0o644)
    }

    writeFileSync(
      join(stage, 'usr/share/applications', `${name}.desktop`),
      desktop(app, `/opt/${name}/${name}`, icon && name)
    )
    writeFileSync(
      join(stage, 'DEBIAN/control'),
      [
        `Package: ${name}`,
        `Version: ${app.version}`,
        `Architecture: ${process.arch === 'x64' ? 'amd64' : process.arch}`,
        `Maintainer: ${app.name}`,
        `Description: ${app.name}`,
        '',
      ].join('\n')
    )
    tool('dpkg-deb', '--root-owner-group', '--build', stage, deb)
    rmSync(stage, {
      recursive: true,
    })
    made.push(deb)
  }

  return made
}

/**
 * Makes the Mac app in `build` beside the app: its host, the bundle in `dist` and what macOS
 * reads about it, signed with what `by` has. With credentials there, Apple notarizes it, and
 * a zip and a disk image of it are made to hand out. It says where each thing it made is.
 */
export function pack(
  root: string,
  app: Config,
  dist: string,
  host: string,
  by: Signer = {}
) {
  if (process.platform === 'win32') {
    return windows(root, app, dist, host)
  }

  if (process.platform === 'linux') {
    return linux(root, app, dist, host)
  }

  if (process.platform !== 'darwin') {
    throw new Error(
      'react-gpui: only a macOS, a Windows or a Linux app can be packaged yet'
    )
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
  bundled(dist, host, join(contents, 'Resources'))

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

  writeFileSync(join(contents, 'Info.plist'), document(info(app, executable)))
  // The host is all the code there is in the app, so signing the app signs it all.
  sign(out, by.identity, app.macos.entitlements)
  if (!by.identity) {
    // Signed by no one, which is enough to open it on the Mac that made it.
    console.log(
      'react-gpui: signed by no one, for want of a Developer ID Application certificate in the keychain: only this Mac opens it'
    )

    return [out]
  }

  console.log(`react-gpui: signed with ${by.name}`)

  if (!by.profile) {
    return [out]
  }

  const zip = join(root, 'build', `${executable}.zip`)
  const image = join(root, 'build', `${executable}.dmg`)
  const zipped = () => tool('ditto', '-c', '-k', '--keepParent', out, zip)

  // Apple takes an archive. What it gives back is stapled to the app, for a Mac that cannot
  // ask Apple about it, so the zip to hand out is made again of the app that has it.
  zipped()
  submit(zip, by.profile)
  tool('xcrun', 'stapler', 'staple', out)
  zipped()

  // The disk image opens to the app beside the folder it is dragged to. It is signed and
  // notarized itself, since it is what a browser marks as downloaded.
  const folder = mkdtempSync(join(tmpdir(), 'react-gpui-'))

  tool('ditto', out, join(folder, basename(out)))
  symlinkSync('/Applications', join(folder, 'Applications'))
  // ponytail: macOS 27 says `hdiutil create` is on its way out, for `diskutil image create`,
  // which a Mac before 26 does not have. It still works; use the other once it does not.
  tool(
    'hdiutil',
    'create',
    '-volname',
    executable,
    '-srcfolder',
    folder,
    '-ov',
    '-format',
    'UDZO',
    image
  )
  sign(image, by.identity)
  submit(image, by.profile)
  tool('xcrun', 'stapler', 'staple', image)

  return [out, zip, image]
}
