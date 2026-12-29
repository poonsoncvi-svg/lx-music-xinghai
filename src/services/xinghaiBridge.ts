export type XingHaiInit = {
  sources?: Record<string, { name?: string; type?: string; qualitys?: Record<string, string> }>
  actions?: string[]
}

type PluginMessage =
  | { channel: 'xinghai'; type: 'inited'; data: XingHaiInit }
  | { channel: 'xinghai'; type: 'http'; id: number; url: string; options?: RequestInit }
  | { channel: 'xinghai'; type: 'request-result'; id: number; result?: unknown; error?: string }
  | { channel: 'xinghai'; type: 'log'; level?: string; message?: string }

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void }

export class XingHaiBridge {
  private frame: HTMLIFrameElement
  private pending = new Map<number, Pending>()
  private nextId = 1
  private messageHandler: (event: MessageEvent) => void
  private initHandler?: (data: XingHaiInit) => void
  private connected = false
  private initResolve?: (data: XingHaiInit) => void
  private diagnosticLogs: string[] = []
  private logHandler?: (message: string) => void
  private gdDisabled = false

  setGdDisabled(disabled: boolean) { this.gdDisabled = disabled }

  constructor(frame: HTMLIFrameElement, onInit?: (data: XingHaiInit) => void, onLog?: (message: string) => void) {
    this.frame = frame
    this.initHandler = onInit
    this.logHandler = onLog
    this.messageHandler = (event) => { void this.handleMessage(event) }
    window.addEventListener('message', this.messageHandler)
  }

  async connect() {
    if (!this.frame.contentWindow) throw new Error('潘公子隔离运行框架尚未就绪')
    const response = await fetch('/api/xinghai-script')
    if (!response.ok) throw new Error(`潘公子脚本加载失败（HTTP ${response.status}）`)
    const script = await response.text()
    if (!script.trim()) throw new Error('潘公子脚本内容为空')
    this.connected = true
    this.diagnosticLogs = [`脚本已下载（${script.length} 字符），准备注入隔离框架`]
    this.logHandler?.(this.diagnosticLogs[0])
    const initialized = new Promise<XingHaiInit>((resolve) => { this.initResolve = resolve })
    this.frame.contentWindow.postMessage({ channel: 'xinghai-host', type: 'load-script', script }, '*')
    try {
      await Promise.race([
        initialized,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error(`潘公子初始化超时（15秒）。最近日志：${this.diagnosticLogs.slice(-5).join('；') || '没有收到隔离框架日志'}`)), 15000)),
      ])
    } catch (error) {
      this.connected = false
      this.initResolve = undefined
      throw error
    }
  }

  request(action: 'musicUrl' | 'lyric' | 'pic', source: string, info: unknown): Promise<unknown> {
    if (!this.connected || !this.frame.contentWindow) {
      return Promise.reject(new Error('潘公子音源尚未连接'))
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      // Vue reactive objects are Proxies and cannot be sent through postMessage.
      // Convert the song metadata to plain structured-cloneable JSON first.
      let safeInfo: unknown
      try {
        safeInfo = JSON.parse(JSON.stringify(info))
      } catch {
        this.pending.delete(id)
        reject(new Error('歌曲信息无法序列化，无法发送给潘公子插件'))
        return
      }
      try {
        this.frame.contentWindow!.postMessage({
          channel: 'xinghai-host', type: 'plugin-request', id,
          payload: { action, source, info: safeInfo },
        }, '*')
      } catch (error) {
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error('发送潘公子请求失败'))
      }
      window.setTimeout(() => {
        const pending = this.pending.get(id)
        if (pending) {
          this.pending.delete(id)
          pending.reject(new Error('潘公子请求超时'))
        }
      }, 30000)
    })
  }

  dispose() {
    window.removeEventListener('message', this.messageHandler)
    for (const item of this.pending.values()) item.reject(new Error('潘公子连接已关闭'))
    this.pending.clear()
    this.connected = false
  }

  private async handleMessage(event: MessageEvent) {
    if (event.source !== this.frame.contentWindow) return
    const message = event.data as PluginMessage
    if (!message || message.channel !== 'xinghai') return

    if (message.type === 'request-result') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.result)
      return
    }

    if (message.type === 'inited') {
      const data = message.data ?? {}
      this.initHandler?.(data)
      this.initResolve?.(data)
      this.initResolve = undefined
      return
    }

    if (message.type === 'http') {
      // A real GD bypass for isolated source diagnostics. Previously setGdDisabled()
      // only changed a flag that was never checked, so plugin requests still reached GD.
      if (this.gdDisabled) {
        try {
          const target = new URL(message.url)
          if (target.hostname === 'music-api.gdstudio.xyz' && target.pathname === '/api.php') {
            const line = '独立测试：已拦截 GD 请求（未发送到上游）'
            this.diagnosticLogs.push(line)
            this.logHandler?.(line)
            this.frame.contentWindow?.postMessage({
              channel: 'xinghai-host', type: 'http-result', id: message.id,
              error: 'GD 已在五平台独立测试中禁用',
            }, '*')
            return
          }
        } catch {
          // Continue through normal proxy handling if the request URL is malformed.
        }
      }
      try {
        const requestStartedAt = performance.now()
        const response = await fetch('/api/xinghai-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: message.url, options: message.options ?? {} }),
          signal: AbortSignal.timeout(18000),
        })
        const result = await response.json() as {
          body?: unknown; error?: string; statusCode?: number;
          elapsedMs?: number; targetHost?: string; targetPath?: string;
          headers?: Record<string, string>
        }
        const requestElapsed = Math.round(performance.now() - requestStartedAt)
        // Log the plugin backend request without exposing query strings or token values.
        try {
          const target = new URL(message.url)
          if (target.pathname.startsWith('/lx/api/') && target.pathname !== '/lx/api/token.php') {
            const body = result.body
            const fields = body && typeof body === 'object' ? Object.keys(body as Record<string, unknown>).slice(0, 8) : []
            const detail = body && typeof body === 'object'
              ? (body as Record<string, unknown>).msg ?? (body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error ?? ''
              : ''
            const line = `潘公子后端请求：${String(message.options?.method ?? 'GET').toUpperCase()} ${target.hostname}${target.pathname}；HTTP ${result.statusCode ?? response.status}；耗时=${result.elapsedMs ?? requestElapsed}ms；字段=${fields.join(',') || typeof body}；说明=${String(result.error ?? detail ?? '无').slice(0, 120)}`
            this.diagnosticLogs.push(line)
            if (this.diagnosticLogs.length > 12) this.diagnosticLogs.shift()
            console.info('[XingHai]', line)
            this.logHandler?.(line)
          }
        } catch {
          // Diagnostics must never interrupt plugin requests.
        }
        // Log safe server-token diagnostics without exposing token values or full request URLs.
        try {
          const target = new URL(message.url)
          if (target.hostname === 'yy.kxwa.top' && target.pathname === '/lx/api/token.php') {
            const body = result.body
            const bodyKeys = body && typeof body === 'object' ? Object.keys(body as Record<string, unknown>).slice(0, 12) : []
            const data = body && typeof body === 'object' ? (body as Record<string, unknown>).data : undefined
            const tokenPresent = !!(data && typeof data === 'object' && typeof (data as Record<string, unknown>).token === 'string' && (data as Record<string, unknown>).token)
            const detail = body && typeof body === 'object'
              ? (body as Record<string, unknown>).msg ?? (body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error ?? ''
              : typeof body === 'string' ? body.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 100) : ''
            const contentType = result.headers?.['content-type'] ?? ''
            const line = `服务器令牌诊断：上游HTTP ${result.statusCode ?? response.status}；响应类型=${String(contentType).slice(0, 60) || '未提供'}；字段=${bodyKeys.join(',') || typeof body}；token=${tokenPresent ? '已返回' : '未返回'}；说明=${String(detail).slice(0, 120) || '无'}`
            this.diagnosticLogs.push(line)
            if (this.diagnosticLogs.length > 12) this.diagnosticLogs.shift()
            console.info('[XingHai]', line)
            this.logHandler?.(line)
          }
          if (target.hostname === 'music-api.gdstudio.xyz' && target.pathname === '/api.php') {
            const body = result.body
            const fields = body && typeof body === 'object' ? Object.keys(body as Record<string, unknown>).slice(0, 12) : []
            const detail = body && typeof body === 'object'
              ? (body as Record<string, unknown>).msg ?? (body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error ?? ''
              : ''
            const code = body && typeof body === 'object' ? (body as Record<string, unknown>).code ?? '' : ''
            const retryAfter = result.headers?.['retry-after'] ?? ''
            const rateLimit = result.headers?.['x-ratelimit-remaining'] ?? ''
            const contentType = result.headers?.['content-type'] ?? ''
            const edgeMeta = [
              result.headers?.['server'] ? `server=${result.headers['server']}` : '',
              result.headers?.['cf-ray'] ? `cf-ray=${result.headers['cf-ray']}` : '',
              result.headers?.['cf-cache-status'] ? `cf-cache=${result.headers['cf-cache-status']}` : '',
              result.headers?.['cf-error-type'] ? `cf-error-type=${result.headers['cf-error-type']}` : '',
              result.headers?.['cf-error-origin'] ? `cf-error-origin=${result.headers['cf-error-origin']}` : '',
              result.headers?.['via'] ? `via=${result.headers['via']}` : '',
              result.headers?.['date'] ? `date=${result.headers['date']}` : '',
            ].filter(Boolean).join('; ')
            const audioUrl = body && typeof body === 'object' ? (body as Record<string, unknown>).url : undefined
            const urlState = typeof audioUrl === 'string' ? (audioUrl.trim() ? `有值(${audioUrl.length}字符)` : '空字符串') : audioUrl == null ? '缺失或为空' : `非字符串(${typeof audioUrl})`
            const rawText = typeof body === 'string' ? body.trim() : ''
            // Keep HTML diagnostics to a short, sanitized title/text excerpt so we can
            // distinguish a Cloudflare-generated block page from an origin error page.
            const htmlTitle = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
              ?.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
              .replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) ?? ''
            const safeText = rawText
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&')
              .replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
            const htmlDetail = htmlTitle ? `页面标题=${htmlTitle}；页面摘要=${safeText}` : safeText
            const summary = `GD响应诊断：HTTP ${result.statusCode ?? response.status}；音频url=${urlState}；Retry-After=${String(retryAfter).slice(0, 40) || '未提供'}；剩余额度=${String(rateLimit).slice(0, 20) || '未提供'}；响应类型=${String(contentType).slice(0, 60) || '未提供'}；字段=${fields.join(',') || typeof body}；code=${String(code).slice(0, 40)}；上游边缘信息=${edgeMeta || '未提供'}；说明=${String(detail).slice(0, 120) || htmlDetail || '无'}`
            this.diagnosticLogs.push(summary)
            if (this.diagnosticLogs.length > 12) this.diagnosticLogs.shift()
            console.info('[XingHai]', summary)
            this.logHandler?.(summary)
          }
        } catch {
          // Diagnostics must never interrupt playback requests.
        }
        this.frame.contentWindow?.postMessage({
          channel: 'xinghai-host', type: 'http-result', id: message.id,
          error: result.error ?? (response.ok ? undefined : `HTTP ${response.status}`),
          statusCode: result.statusCode ?? response.status,
          headers: result.headers ?? {},
          body: result.body,
        }, '*')
      } catch (error) {
        this.frame.contentWindow?.postMessage({
          channel: 'xinghai-host', type: 'http-result', id: message.id,
          error: '潘公子代理请求失败：' + (error instanceof Error ? error.message : '网络请求失败'),
        }, '*')
      }
      return
    }

    if (message.type === 'log') {
      const line = `[${message.level ?? 'info'}] ${message.message ?? '无详细信息'}`
      this.diagnosticLogs.push(line)
      if (this.diagnosticLogs.length > 12) this.diagnosticLogs.shift()
      console.info('[XingHai]', line)
      this.logHandler?.(line)
    }
  }
}

export const xinghaiFrameDocument = `<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<script>
(() => {
  const report = (level, message) => parent.postMessage({channel:'xinghai',type:'log',level,message:String(message)}, '*')
  window.addEventListener('error', event => { const detail = event.error?.stack || (event.error?.name ? event.error.name + ': ' + event.error.message : '无可读取的异常堆栈'); report('error', '隔离框架脚本异常：' + (event.message || '未知错误') + '（' + (event.filename || 'inline') + ':' + (event.lineno || 0) + ':' + (event.colno || 0) + '）；详情：' + detail) })
  window.addEventListener('unhandledrejection', event => report('error', '隔离框架未处理的 Promise 异常：' + (event.reason?.stack || event.reason || '未知原因')))
  report('info', '隔离框架就绪，等待潘公子脚本注入')
  const listeners = new Map()
  const pending = new Map()
  let requestId = 1
  const EVENT_NAMES = { inited: 'inited', request: 'request' }
  const on = (name, handler) => {
    if (!listeners.has(name)) listeners.set(name, [])
    listeners.get(name).push(handler)
  }
  const send = (name, data) => {
    if (name === EVENT_NAMES.inited) parent.postMessage({channel:'xinghai',type:'inited',data}, '*')
  }
  const toWireValue = (value, seen = new WeakSet(), depth = 0) => {
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return undefined
    if (depth > 8) return undefined
    if (value instanceof URL) return value.href
    if (typeof Headers !== 'undefined' && value instanceof Headers) return Object.fromEntries(value.entries())
    if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) return value.toString()
    if (typeof FormData !== 'undefined' && value instanceof FormData) {
      const entries = []
      for (const [key, item] of value.entries()) entries.push([key, typeof item === 'string' ? item : item.name || '[binary]'])
      return { __formData: entries }
    }
    if (typeof value === 'object') {
      if (seen.has(value)) return undefined
      seen.add(value)
      if (Array.isArray(value)) return value.map(item => toWireValue(item, seen, depth + 1))
      const output = {}
      let entries = []
      try { entries = Object.entries(value) } catch (_) { return undefined }
      for (const [key, item] of entries) {
        if (key === 'signal') continue
        try { const safe = toWireValue(item, seen, depth + 1); if (safe !== undefined) output[key] = safe } catch (_) {}
      }
      return output
    }
    return undefined
  }
  const request = (url, options, callback) => {
    const id = requestId++
    pending.set(id, callback)
    try {
      const safeOptions = toWireValue(options || {}) || {}
      parent.postMessage({channel:'xinghai',type:'http',id,url:String(url),options:safeOptions}, '*')
    } catch (error) {
      pending.delete(id)
      callback(new Error('潘公子网络请求参数传递失败：' + (error instanceof Error ? error.message : String(error))))
    }
  }
  globalThis.lx = { EVENT_NAMES, on, send, request, env: 'web' }

  window.addEventListener('message', async (event) => {
    const msg = event.data
    if (!msg || msg.channel !== 'xinghai-host') return
    if (msg.type === 'load-script') {
      try {
        const script = document.createElement('script')
        script.onerror = event => report('error', '潘公子脚本元素加载错误：' + String(event?.message || event || '未知错误'))
        script.textContent = msg.script + '\\n//# sourceURL=xinghai-source.js'
        document.body.appendChild(script)
        report('info', '潘公子脚本标签已注入，等待 inited 初始化事件')
      } catch (error) {
        report('error', '注入潘公子脚本失败：' + (error?.stack || error))
      }
    }
    if (msg.type === 'http-result') {
      const callback = pending.get(msg.id)
      if (!callback) return
      pending.delete(msg.id)
      callback(msg.error ? new Error(msg.error) : null, { body: msg.body, statusCode: msg.statusCode, headers: msg.headers || {} })
    }
    if (msg.type === 'plugin-request') {
      const handlers = listeners.get(EVENT_NAMES.request) || []
      try {
        if (!handlers.length) throw new Error('插件没有注册 request 事件')
        let result
        for (const handler of handlers) result = await handler(msg.payload)
        const seen = new WeakSet()
        const toWireValue = (value, depth = 0) => {
          if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
          if (typeof value === 'bigint') return value.toString()
          if (typeof value === 'function' || typeof value === 'symbol') return undefined
          if (depth > 8) return undefined
          if (value instanceof URL) return value.href
          if (value instanceof Error) return { name: value.name, message: value.message }
          if (typeof value === 'object') {
            if (seen.has(value)) return undefined
            seen.add(value)
            if (Array.isArray(value)) return value.map(item => toWireValue(item, depth + 1))
            const output = {}
            let entries = []
            try { entries = Object.entries(value) } catch (_) { return String(value) }
            for (const [key, item] of entries) {
              try { const safe = toWireValue(item, depth + 1); if (safe !== undefined) output[key] = safe } catch (_) {}
            }
            return output
          }
          return undefined
        }
        const safeResult = toWireValue(result)
        parent.postMessage({channel:'xinghai',type:'request-result',id:msg.id,result:safeResult}, '*')
      } catch (error) {
        parent.postMessage({channel:'xinghai',type:'request-result',id:msg.id,error:'潘公子插件 musicUrl 处理失败：' + String(error)}, '*')
      }
    }
  })
})()
</script></body></html>`
