// The companion this app needs, pinned at build time by tools/required-companion.mjs write (docs/RELEASE.md):
// its npm version and dist.integrity. Without an integrity (development builds) the phone does not install it.
export const REQUIRED_COMPANION: { version: string; integrity?: string } = { version: '0.8.27' }
