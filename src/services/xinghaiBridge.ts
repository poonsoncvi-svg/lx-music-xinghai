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

  constructor(frame: HTMLIFrameElement, onInit?: (data: XingHaiInit) => void) {
    this.frame = frame
    this.initHandler = onInit
    this.messageHandler = (event) => { void this.handleMessage(event) }
    window.addEventListener('message', this.messageHandler)
  }

  async connect() {
    if (!this.frame.contentWindow) throw new Error('星海隔离运行框架尚未就绪')
    const response = await fetch('/api/xinghai-script')
    if (!response.ok) throw new Error(`星海脚本加载失败（HTTP ${response.status}）`)
    const script = await response.text()
    if (!script.trim()) throw new Error('星海脚本内容为空')
    this.connected = true
    const initialized = new Promise<XingHaiInit>((resolve) => { this.initResolve = resolve })
    this.frame.contentWindow.postMessage({ channel: 'xinghai-host', type: 'load-script', script }, '*')
    try {
      await Promise.race([
        initialized,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('星海脚本已加载，但未在 15 秒内完成初始化')), 15000)),
      ])
    } catch (error) {
      this.connected = false
      this.initResolve = undefined
      throw error
    }
  }

  request(action: 'musicUrl' | 'lyric' | 'pic', source: string, info: unknown): Promise<unknown> {
    if (!this.connected || !this.frame.contentWindow) {
      return Promise.reject(new Error('星海音源尚未连接'))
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
        reject(new Error('歌曲信息无法序列化，无法发送给星海插件'))
        return
      }
      try {
        this.frame.contentWindow!.postMessage({
          channel: 'xinghai-host', type: 'plugin-request', id,
          payload: { action, source, info: safeInfo },
        }, '*')
      } catch (error) {
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error('发送星海请求失败'))
      }
      window.setTimeout(() => {
        const pending = this.pending.get(id)
        if (pending) {
          this.pending.delete(id)
          pending.reject(new Error('星海请求超时'))
        }
      }, 30000)
    })
  }

  dispose() {
    window.removeEventListener('message', this.messageHandler)
    for (const item of this.pending.values()) item.reject(new Error('星海连接已关闭'))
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
      try {
        const response = await fetch('/api/xinghai-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: message.url, options: message.options ?? {} }),
        })
        const result = await response.json() as { body?: unknown; error?: string; statusCode?: number; headers?: Record<string, string> }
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
          error: '星海代理请求失败：' + (error instanceof Error ? error.message : '网络请求失败'),
        }, '*')
      }
      return
    }

    if (message.type === 'log') {
      console.info('[XingHai]', message.level ?? 'info', message.message ?? '')
    }
  }
}

export const xinghaiFrameDocument = `<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<script>
(() => {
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
      callback(new Error('星海网络请求参数传递失败：' + (error instanceof Error ? error.message : String(error))))
    }
  }
  globalThis.lx = { EVENT_NAMES, on, send, request, env: 'web' }

  window.addEventListener('message', async (event) => {
    const msg = event.data
    if (!msg || msg.channel !== 'xinghai-host') return
    if (msg.type === 'load-script') {
      try {
        const script = document.createElement('script')
        script.textContent = msg.script
        document.body.appendChild(script)
      } catch (error) {
        parent.postMessage({channel:'xinghai',type:'log',level:'error',message:String(error)}, '*')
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
        parent.postMessage({channel:'xinghai',type:'request-result',id:msg.id,error:'星海插件 musicUrl 处理失败：' + String(error)}, '*')
      }
    }
  })
})()
</script></body></html>`
