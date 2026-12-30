// Reads react-gpui's own types, with the comments on them, so that the reference says what the
// code does. It is read once, as the site is built, and again in development whenever one of
// the files it is in changes.

import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SPACE = /\s+/gu
// A string in double quotes with no quote in it, written as the rest of the code writes one.
const DOUBLE_QUOTED = /"(?<text>[^"'`]*)"/gu

// What cannot be written to says nothing to someone reading what a value is.
const READONLY = /\breadonly (?=[\w[{(])/gu

// What a package calls a handler for itself, which nobody else can look up.
const HANDLER = /\bHandler<(?<event>\w+)>/gu

// Another of react-gpui's own, which comes to this for a reader.
const OPENS_ALONE = 'OpensAlone<Id>'

const tidy = (type: string) =>
  type
    .replace(SPACE, ' ')
    .replace(HANDLER, '(event: $<event>, app: Application) => void')
    .replace(OPENS_ALONE, 'boolean')
    .replace(READONLY, '')
    .replace(DOUBLE_QUOTED, "'$<text>'")
const BAR_AT_START = /^\| /u

const packages = join(process.cwd(), '../../packages')

const PACKAGES = ['audio', 'core', 'networking', 'storage', 'ui', 'video']

let program: ts.Program | undefined
let readAt = 0

/** When a file of the packages' last changed. */
const changed = () =>
  Math.max(
    ...PACKAGES.flatMap((name) => {
      const src = join(packages, name, 'src')

      return readdirSync(src, {
        recursive: true,
      }).map((file) => statSync(join(src, String(file))).mtimeMs)
    })
  )

function load() {
  const latest = process.env.NODE_ENV === 'development' ? changed() : 0

  if (program && latest <= readAt) {
    return program
  }

  readAt = latest
  program = ts.createProgram(
    PACKAGES.map((name) => join(packages, name, 'src/index.ts')),
    {
      jsx: ts.JsxEmit.ReactJSX,
      lib: ['lib.es2023.d.ts'],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      types: [],
    }
  )

  return program
}

const ours = (node: ts.Node) =>
  node.getSourceFile().fileName.startsWith(packages) &&
  !node.getSourceFile().fileName.includes('node_modules')

/** The interface or the type of this name. One that is exported is taken over one that is not. */
function find(name: string) {
  const found = load()
    .getSourceFiles()
    .flatMap((file) => (ours(file) ? [...file.statements] : []))
    .filter(
      (statement) =>
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name
    ) as (ts.InterfaceDeclaration | ts.TypeAliasDeclaration)[]
  const exported = found.find((node) =>
    node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)
  )

  if (!found[0]) {
    throw new Error(`docs: react-gpui has no type called ${name}`)
  }

  return exported ?? found[0]
}

const printer = ts.createPrinter({
  removeComments: true,
})

const print = (node: ts.Node) =>
  printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())

/** A type as it is written in the code, without its comments. */
export const source = (name: string) => print(find(name))

/** What a type is, on one line, and the comment on it. */
export function alias(name: string) {
  const node = find(name)
  const symbol = load().getTypeChecker().getSymbolAtLocation(node.name)
  const written = ts.isTypeAliasDeclaration(node)
    ? print(node.type)
    : `{ ${node.members.map(print).join(' ')} }`

  return {
    description: ts.displayPartsToString(
      symbol?.getDocumentationComment(load().getTypeChecker())
    ),
    type: tidy(written).replace(BAR_AT_START, ''),
  }
}

export interface Member {
  /** What it is when left out, from the comment's `@default`. */
  default?: string
  /** The comment on it, in Markdown. */
  description: string
  name: string
  optional: boolean
  type: string
}

/** What the comment on a member says it is when left out. */
function defaultOf(symbol: ts.Symbol, checker: ts.TypeChecker) {
  const tag = symbol
    .getJsDocTags(checker)
    .find(({ name }) => name === 'default')

  return tag && ts.displayPartsToString(tag.text)
}

/** The members of an object in a type which are objects with comments of their own. */
const inside = (type?: ts.TypeNode) =>
  type &&
  ts.isTypeLiteralNode(type) &&
  type.members.some((member) => ts.getJSDocCommentsAndTags(member).length > 0)
    ? type
    : undefined

/**
 * Whether a member is in the tables. What is React's is not, such as every attribute an SVG
 * can have, nor what is declared `never` for TypeScript to refuse.
 */
const listed = (declaration?: ts.Declaration): declaration is ts.Declaration =>
  Boolean(declaration && ours(declaration)) &&
  !(
    declaration &&
    ts.isPropertySignature(declaration) &&
    declaration.type?.kind === ts.SyntaxKind.NeverKeyword
  )

/**
 * What is in a type, with what it is made from. `without` names types it is made from whose
 * members are left out.
 */
export function members(name: string, without: string[] = []) {
  const checker = load().getTypeChecker()

  const read = (type: ts.Type, prefix = ''): Member[] =>
    checker.getPropertiesOfType(type).flatMap((symbol): Member[] => {
      const declaration = symbol.declarations?.[0]

      if (!listed(declaration)) {
        return []
      }

      const { parent } = declaration

      if (
        ts.isInterfaceDeclaration(parent) &&
        without.includes(parent.name.text)
      ) {
        return []
      }

      const typed = ts.isPropertySignature(declaration)
        ? declaration.type
        : undefined
      const member = {
        default: defaultOf(symbol, checker),
        description: ts.displayPartsToString(
          symbol.getDocumentationComment(checker)
        ),
        name: prefix + symbol.name,
        optional: ts.isPropertySignature(declaration)
          ? Boolean(declaration.questionToken)
          : false,
        type: tidy(
          typed
            ? print(typed)
            : checker.typeToString(
                checker.getTypeOfSymbolAtLocation(symbol, declaration)
              )
        ),
      }
      const nested = inside(typed)

      return nested
        ? [
            {
              ...member,
              type: 'object',
            },
            ...read(
              checker.getTypeFromTypeNode(nested),
              `${prefix}${symbol.name}.`
            ),
          ]
        : [member]
    })

  return read(checker.getTypeAtLocation(find(name).name))
}
