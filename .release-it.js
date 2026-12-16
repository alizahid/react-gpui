import manifest from './package.json' with { type: 'json' }

// The changelog is for what apps are built with: commits for the docs site are left out.
const hidden = (commit) => commit.scope !== 'docs'
const unscoped = (commit) => ({
  ...commit,
  scope: null,
})

/** @type {import('release-it').Config} */
export default {
  // the first release is 0.1.0, whatever is in it. 0.0.0 is what is not released
  ...(manifest.version === '0.0.0' && { increment: 'minor' }),
  // release-it fills in the version itself
  git: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: release-it's placeholder
    commitMessage: 'chore: release v${version}',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: release-it's placeholder
    tagName: 'v${version}',
  },
  // a release on github for the tag, with the version's changelog as its
  // notes. needs GITHUB_TOKEN, which the release script takes from gh
  github: {
    release: true,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: release-it's placeholder
    releaseName: 'v${version}',
  },
  npm: {
    publish: false,
  },
  hooks: {
    'before:init': ['bun run check', 'bun run typecheck', 'bun run test'],
    'after:bump': [
      // biome-ignore lint/suspicious/noTemplateCurlyInString: release-it's placeholder
      'bun scripts/version.ts ${version}',
      'bun install',
      'bun run prebuilt',
    ],
    'after:release':
      'for package in packages/*/; do (cd $package && bun publish --access public) || exit 1; done',
  },
  plugins: {
    '@release-it/conventional-changelog': {
      infile: 'changelog.md',
      // packages share a minor line: a feature is a patch within it, and only a
      // breaking change starts the next
      preset: {
        name: 'conventionalcommits',
        preMajor: true,
      },
      writerOpts: {
        // commits lose their scope. breaking changes are notes with a commit of
        // their own, so they get the same; their heading is the commit footer's
        // keyword, in capitals, and their text is wrapped as the commit message
        // was. every heading is in sentence case
        finalizeContext: (context) => ({
          ...context,
          commitGroups: context.commitGroups
            .map((group) => ({
              ...group,
              commits: group.commits.filter(hidden).map(unscoped),
              // "Bug Fixes" becomes "Bug fixes"
              title: group.title.charAt(0) + group.title.slice(1).toLowerCase(),
            }))
            .filter((group) => group.commits.length > 0),
          noteGroups: context.noteGroups
            .map((group) => ({
              ...group,
              notes: group.notes
                .filter((note) => hidden(note.commit))
                .map((note) => ({
                  ...note,
                  commit: unscoped(note.commit),
                  text: note.text.replace(/\s*\n\s*/gu, ' '),
                })),
              title:
                group.title === 'BREAKING CHANGES'
                  ? '⚠ Breaking changes'
                  : group.title,
            }))
            .filter((group) => group.notes.length > 0),
        }),
      },
    },
  },
}
