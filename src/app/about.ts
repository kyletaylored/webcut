/** What this build is, for the interface. The version lives in package.json only. */
import { version } from '../../package.json'

const REPOSITORY = 'https://github.com/kyletaylored/webcut'

/** Development builds can hold changes that no release has. */
export const versionLabel = `v${version}${import.meta.env.DEV ? ' (development)' : ''}`

export const guideUrl = `${import.meta.env.BASE_URL}guide/`
export const faqUrl = `${import.meta.env.BASE_URL}faq/`

export const aboutLinks = [
  { label: 'Guide', href: guideUrl },
  { label: 'FAQ', href: faqUrl },
  { label: 'Release notes', href: `${REPOSITORY}/releases` },
  { label: 'Source code', href: REPOSITORY },
  { label: 'Report a problem', href: `${REPOSITORY}/issues` },
]
