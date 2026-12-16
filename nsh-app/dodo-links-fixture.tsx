// Synthetic corpus through the final native TextView document, not raw mdast.
import { Storage, Text } from 'nsh'
import { TextView } from 'nsh/base'
import cases from '../host/test/fixtures/dodo-links.json'

const results = cases.map(({ markdown }) => {
  const found = new Set<string>()
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'link') {
      const session = /^#dsh-session\/([^/\s]+\/[^/\s]+)$/.exec(node.url)?.[1]
      if (session) found.add(session)
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object') visit(value)
    }
  }
  visit(TextView.parse(markdown))
  return [...found].sort()
})
await Storage.setItem('textview-links', JSON.stringify(results))
export default () => <Text>Markdown link check</Text>
