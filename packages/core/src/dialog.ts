import { ask } from './host'

export interface OpenDialogOptions {
  /**
   * Whether a directory can be chosen.
   * @default false
   */
  directories?: boolean
  /**
   * Whether a file can be chosen.
   * @default true
   */
  files?: boolean
  /**
   * Whether more than one can be chosen.
   * @default false
   */
  multiple?: boolean
  /** The label of the button that chooses, in place of the platform's "Open". */
  prompt?: string
}

export interface SaveDialogOptions {
  /** The directory it starts in, as an absolute path. Where it last was when there is none. */
  directory?: string
  /** The name it starts with. */
  name?: string
}

/** The platform's dialogs for files. Both reject when the platform cannot show one. */
export interface DialogApi {
  /**
   * Asks for files or directories that are there. GPUI's `prompt_for_paths`. Resolves to their
   * paths, or to an empty list when nothing was chosen.
   */
  open: (options?: OpenDialogOptions) => Promise<string[]>
  /**
   * Asks where to save a file. GPUI's `prompt_for_new_path`. Resolves to the path, or to
   * `undefined` when none was chosen. It writes nothing: the path is for the app to use.
   */
  save: (options?: SaveDialogOptions) => Promise<string | undefined>
}

export const Dialog: DialogApi = {
  open: (options = {}) => ask('openDialog', options),
  save: async (options = {}) =>
    (await ask<string | null>('saveDialog', options)) ?? undefined,
}
