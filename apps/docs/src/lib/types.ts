// Reads react-gpui's own types, with the comments on them, so that the reference says what the
// code does. It is read once, as the site is built.

import { join } from 'node:path'
import ts from 'typescript'

const SPACE = /\s+/gu

const packages = join(process.cwd(), '../../packages')

let program: ts.Program | undefined

function load() {
  program ??= ts.createProgram(
    ['core', 'networking', 'storage'].map((name) =>
      join(packages, name, 'src/index.ts')
    ),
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

/** The interface or the type of this name, exported or not. */
function find(name: string) {
  for (const file of load().getSourceFiles()) {
    for (const statement of ours(file) ? file.statements : []) {
      if (
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name
      ) {
        return statement
      }
    }
  }

  throw new Error(`docs: react-gpui has no type called ${name}`)
}

const printer = ts.createPrinter({
  removeComments: true,
})

const print = (node: ts.Node) =>
  printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())

/** A type as it is written in the code, without its comments. */
export const source = (name: string) => print(find(name))

export interface Member {
  /** The comment on it, in Markdown. */
  description: string
  name: string
  optional: boolean
  type: string
}

/** The members of an object in a type which are objects with comments of their own. */
const inside = (type?: ts.TypeNode) =>
  type &&
  ts.isTypeLiteralNode(type) &&
  type.members.some((member) => ts.getJSDocCommentsAndTags(member).length > 0)
    ? type
    : undefined

/**
 * What is in a type, with what it is made from. `without` names types it is made from whose
 * members are left out.
 */
export function members(name: string, without: string[] = []) {
  const checker = load().getTypeChecker()

  const read = (type: ts.Type, prefix = ''): Member[] =>
    checker.getPropertiesOfType(type).flatMap((symbol): Member[] => {
      const declaration = symbol.declarations?.[0]

      // Not what is React's, such as every attribute an SVG can have.
      if (!(declaration && ours(declaration))) {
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
        description: ts.displayPartsToString(
          symbol.getDocumentationComment(checker)
        ),
        name: prefix + symbol.name,
        optional: ts.isPropertySignature(declaration)
          ? Boolean(declaration.questionToken)
          : false,
        type: (typed
          ? print(typed)
          : checker.typeToString(
              checker.getTypeOfSymbolAtLocation(symbol, declaration)
            )
        ).replace(SPACE, ' '),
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
