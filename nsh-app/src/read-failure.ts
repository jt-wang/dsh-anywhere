export type ReadFailure = 'off' | 'unauthorized' | 'forbidden' | 'offline' | 'failed'

export function readFailure(e: unknown): ReadFailure {
  const error = e as { code?: string; message?: string } | undefined
  const code = error?.code ?? ''
  if (code === 'unauthorized') return 'unauthorized'
  if (code === 'http/403' || code === 'gateway/access-denied') return 'forbidden'
  if (code === 'network' || code === 'timeout' || /^http\/5\d\d$/.test(code)) return 'offline'
  if (code === 'http/404' || /^gateway\/(method|service|invocation|definition)-unavailable$/.test(code)
    || /not[-_ ]?found|unknown[-_ ]?method/i.test(code) || /not found/i.test(error?.message ?? '')) return 'off'
  return 'failed'
}
