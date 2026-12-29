interface Env {}
const ALLOWED_TARGETS = [
  { origin: 'https://yy.kxwa.top', path: '/lx/api/' },
  { origin: 'https://yy.zddyr.top', path: '/lx/api/' },
  { origin: 'https://zrcdy.dpdns.org', path: '/lx/api/' },
  { origin: 'https://music-api.gdstudio.xyz', path: '/api.php' },
] as const

type ProxyOptions = RequestInit & { timeout?: number }

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
  const startedAt = Date.now()
  let target: URL | undefined
  try {
    const input = await request.json() as { url?: string; options?: ProxyOptions }
    if (!input.url) return Response.json({ error: '缺少请求地址' }, { status: 400 })
    target = new URL(input.url)
    const allowed = ALLOWED_TARGETS.some(({ origin, path }) =>
      target!.origin === origin && (path.endsWith('/') ? target!.pathname.startsWith(path) : target!.pathname === path)
    )
    if (!allowed) {
      return Response.json({ error: '请求目标不在潘公子 API 白名单内' }, { status: 403 })
    }

    const options = input.options ?? {}
    const method = String(options.method ?? 'GET').toUpperCase()
    if (!['GET', 'POST'].includes(method)) {
      return Response.json({ error: '不允许的请求方法' }, { status: 405 })
    }

    // Honor the timeout requested by the plugin (typically 3–8 seconds).
    // Cap it to prevent a stalled upstream from occupying the Pages function indefinitely.
    const requestedTimeout = Number(options.timeout)
    // The plugin hard-codes a 6s token timeout, which is too short for this
    // upstream at peak latency. Give token issuance up to 15s; keep all other
    // requests bounded by the plugin's requested timeout.
    const isTokenRequest = target.pathname === '/lx/api/token.php'
    const timeoutMs = isTokenRequest
      ? 15000
      : Number.isFinite(requestedTimeout) && requestedTimeout > 0
        ? Math.max(1000, Math.min(15000, requestedTimeout))
        : 10000
    const incomingHeaders = new Headers(options.headers)
    const headers = new Headers()
    for (const name of ['accept', 'content-type', 'x-client', 'x-token', 'user-agent']) {
      const value = incomingHeaders.get(name)
      if (value) headers.set(name, value)
    }
    if (!headers.has('user-agent')) headers.set('user-agent', 'lx-music')

    let requestBody: BodyInit | undefined
    if (method === 'POST' && options.body != null) {
      requestBody = typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body)
      if (!headers.has('content-type') && typeof options.body !== 'string') {
        headers.set('content-type', 'application/json')
      }
    }

    const upstream = await fetch(target.toString(), {
      method,
      headers,
      body: requestBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (upstream.status >= 300 && upstream.status < 400) {
      return Response.json({
        error: '潘公子 API 返回重定向，已按安全策略拒绝',
        elapsedMs: Date.now() - startedAt,
        targetHost: target.hostname,
        targetPath: target.pathname,
      }, { status: 502 })
    }
    const text = await upstream.text()
    let responseBody: unknown = text
    try { responseBody = JSON.parse(text) } catch { /* keep text response */ }
    return Response.json({
      body: responseBody,
      statusCode: upstream.status,
      elapsedMs: Date.now() - startedAt,
      targetHost: target.hostname,
      targetPath: target.pathname,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? '',
        'retry-after': upstream.headers.get('retry-after') ?? '',
        'x-ratelimit-limit': upstream.headers.get('x-ratelimit-limit') ?? '',
        'x-ratelimit-remaining': upstream.headers.get('x-ratelimit-remaining') ?? '',
        'x-ratelimit-reset': upstream.headers.get('x-ratelimit-reset') ?? '',
        'server': upstream.headers.get('server') ?? '',
        'cf-ray': upstream.headers.get('cf-ray') ?? '',
        'cf-cache-status': upstream.headers.get('cf-cache-status') ?? '',
        'cf-error-type': upstream.headers.get('cf-error-type') ?? '',
        'cf-error-origin': upstream.headers.get('cf-error-origin') ?? '',
        'via': upstream.headers.get('via') ?? '',
        'date': upstream.headers.get('date') ?? '',
      },
    }, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return Response.json({
      error: timedOut ? '上游请求超时（已按插件 timeout 中止）' : error instanceof Error ? error.message : '潘公子代理请求失败',
      statusCode: timedOut ? 504 : 502,
      elapsedMs: Date.now() - startedAt,
      targetHost: target?.hostname ?? '',
      targetPath: target?.pathname ?? '',
    }, {
      status: timedOut ? 504 : 502,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
}
