// The types of every path and param, all of them worked out from the app's route table.
//
// The table is typed by its keys and its `params`, never by its components. A screen uses these
// types, so a table that asked what its screens are would ask itself, and TypeScript gives up on
// that by calling everything `any`. That is why `Routes` takes any object, and `createRouter`
// checks what is in it when the app starts.

/** How a param is read from a path: one of some strings, or what a function makes of the text. */
export type Param = readonly string[] | ((value: string) => unknown)

/** An app's route table, as `createRouter` takes it. */
export interface Routes {
  readonly [path: string]: object
}

/**
 * The app's routes, which type every path and param. Fill it in beside the table:
 *
 * ```ts
 * declare module '@react-gpui/router' {
 *   interface Register {
 *     routes: typeof router.routes
 *   }
 * }
 * ```
 */
// biome-ignore lint/suspicious/noEmptyInterface: an app adds to it
export interface Register {}

type Registered = Register extends { routes: infer R } ? R : never

type Nothing = Record<never, never>

type Declared<V> = V extends { params: infer D } ? D : Nothing

type Join<Base extends string, Key extends string> = Key extends '/'
  ? Base extends ''
    ? '/'
    : Base
  : `${Base}/${Key extends `/${infer Rest}` ? Rest : Key}`

/** Every screen and layout, with its whole path and the params declared on it and above it. */
type Entries<T, Base extends string, Above> = {
  [K in keyof T & string]: T[K] extends { routes: infer R }
    ?
        | {
            params: Above & Declared<T[K]>
            path: Join<Base, K>
            screen: false
          }
        | Entries<
            R,
            K extends '/' ? Base : Join<Base, K>,
            Above & Declared<T[K]>
          >
    : {
        params: Above & Declared<T[K]>
        path: Join<Base, K>
        screen: true
      }
}[keyof T & string]

type Table = Entries<Registered, '', Nothing>

/** The paths that can be gone to: those of screens. */
export type Path = Extract<Table, { screen: true }>['path']

/** The paths of screens and of layouts, which are what the params hooks take. */
export type Scope = Table['path']

type PathName<P> = P extends `${string}:${infer Rest}`
  ? Rest extends `${infer Name}/${infer Tail}`
    ? Name | PathName<Tail>
    : Rest
  : never

type ScreenAt<P> = Extract<Table, { path: P; screen: true }>

type DeclaredAt<P> = [ScreenAt<P>] extends [never]
  ? Extract<Table, { path: P }>['params']
  : ScreenAt<P>['params']

type Value<D, K> = K extends keyof D
  ? D[K] extends readonly (infer V)[]
    ? V
    : D[K] extends (value: string) => infer V
      ? V
      : string
  : string

type Flat<T> = { [K in keyof T]: T[K] }

/** The params of a path: those in it, and the optional ones declared for it. */
export type Params<P extends Scope> = Flat<
  { [K in PathName<P>]: Value<DeclaredAt<P>, K> } & {
    [K in Exclude<keyof DeclaredAt<P> & string, PathName<P>>]?: Value<
      DeclaredAt<P>,
      K
    >
  }
>

/** Where to go: a path, with the params it needs. */
export type To = {
  [P in Path]: { to: P } & ([PathName<P>] extends [never]
    ? [keyof DeclaredAt<P>] extends [never]
      ? { params?: never }
      : { params?: Params<P> }
    : { params: Params<P> })
}[Path]

type AnyParams = { [P in Scope]: Params<P> }[Scope]

type NameIn<T> = T extends unknown ? keyof T : never

type ValueIn<T, K> = T extends unknown
  ? K extends keyof T
    ? T[K]
    : never
  : never

/** Params to change: those of the path `P`, or where none is given, any that the app has. */
export type Changes<P> = [P] extends [never]
  ? { [K in NameIn<AnyParams>]?: ValueIn<AnyParams, K> }
  : Partial<Params<P & Scope>>
