const host = process.env.VERCEL_PROJECT_PRODUCTION_URL

/** Where the site is, which links that leave it start with. Set `SITE_URL` as it is built. */
export const site =
  process.env.SITE_URL ?? (host ? `https://${host}` : 'http://localhost:3000')

export const description =
  'Build native desktop apps for macOS, Windows and Linux with React and GPUI.'
