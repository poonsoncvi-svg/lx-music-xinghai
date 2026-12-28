interface Env {}
const ALLOWED_TARGETS = [
  { origin: 'https://yy.zddyr.top', path: '/lx/api/' },
  { origin: 'https://zrcdy.dpdns.org', path: '/lx/api/' },
  { origin: 'https://music-api.gdstudio.xyz', path: '/api.php' },
] as const

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
  try {
    const input = await request.json() as { url?: string; options?: RequestInit }
    if (!input.url) return Response.json({ error: '缺少请求地址' }, { status: 400 })
    const target = new URL(input.url)
    const allowed = ALLOWED_TARGETS.some(({ origin, path }) =>
      target.origin === origin && (path.endsWith('/') ? target.pathname.startsWith(path) : target.pathname === path)
    )
    if (!allowed) {
      return Response.json({ error: '请求目标不在潘公子 API 白名单内' }, { status: 403 })
    }

    const options = input.options ?? {}
    const method = String(options.method ?? 'GET').toUpperCase()
    if (!['GET', 'POST'].includes(method)) {
      return Response.json({ error: '不允许的请求方法' }, { status: 405 })
    }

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
    })
    if (upstream.status >= 300 && upstream.status < 400) {
      return Response.json({ error: '潘公子 API 返回重定向，已按安全策略拒绝' }, { status: 502 })
    }
    const text = await upstream.text()
    let responseBody: unknown = text
    try { responseBody = JSON.parse(text) } catch { /* keep text response */ }
    return Response.json({
      body: responseBody,
      statusCode: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? '',
        'retry-after': upstream.headers.get('retry-after') ?? '',
        'x-ratelimit-limit': upstream.headers.get('x-ratelimit-limit') ?? '',
        'x-ratelimit-remaining': upstream.headers.get('x-ratelimit-remaining') ?? '',
        'x-ratelimit-reset': upstream.headers.get('x-ratelimit-reset') ?? '',
        // Preserve safe edge metadata so a 521 can be attributed to the
        // upstream CDN/origin rather than the Pages bridge itself.
        'server': upstream.headers.get('server') ?? '',
        'cf-ray': upstream.headers.get('cf-ray') ?? '',
        'cf-cache-status': upstream.headers.get('cf-cache-status') ?? '',
        'cf-error-type': upstream.headers.get('cf-error-type') ?? '',
        'cf-error-origin': upstream.headers.get('cf-error-origin') ?? '',
        'via': upstream.headers.get('via') ?? '',
        'date': upstream.headers.get('date') ?? '',
      },
    }, {
      // Keep the bridge transport successful; pass the real upstream status
      // inside the payload so the XingHai plugin can inspect resp.statusCode.
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '潘公子代理请求失败' }, { status: 502 })
  }
}
