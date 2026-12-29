const SOURCE_URLS = [
  // v3.2.23 tries the official XingHai backend before falling back to GD for Netease.
  'https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/3.2.23.js',
]

export const onRequestGet: PagesFunction = async () => {
  const failures: string[] = []
  for (const sourceUrl of SOURCE_URLS) {
    try {
      const response = await fetch(sourceUrl, {
        headers: {
          'Accept': 'application/javascript, text/javascript, */*',
          'User-Agent': 'LX-Music-XingHai-Loader/1.0',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) {
        failures.push(`${new URL(sourceUrl).hostname}: HTTP ${response.status}`)
        continue
      }
      let script = await response.text()
      if (!script.trim() || !script.includes("const SCRIPT_VERSION = 'v3.2.23'")) {
        failures.push(`${new URL(sourceUrl).hostname}: 不是预期的 XingHai v3.2.23 脚本`)
        continue
      }
      // Enforce the user's no-GD requirement: Netease must report the XingHai
      // backend error instead of silently falling back to GD.
      const gdFallback = [
        '        if (!result.url && GD_SUPPORTED_QUALITIES.has(actualQuality)) {',
        '            try {',
        '                result = await getWyGDUrl(id, actualQuality);',
        '            } catch (e) {',
        '                lastError = `GD接口失败: ${e.message}`;',
        '            }',
        '        }',
      ].join('\\n')
      if (!script.includes(gdFallback)) {
        failures.push(`${new URL(sourceUrl).hostname}: 无法安全定位网易云 GD 回退代码`)
        continue
      }
      script = script.replace(gdFallback, `        // GD fallback intentionally disabled; use XingHai backend only.`)
      return new Response(script, {
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-XingHai-Script-Source': new URL(sourceUrl).hostname,
          'X-XingHai-Script-Version': 'v3.2.23',
        },
      })
    } catch (error) {
      failures.push(`${new URL(sourceUrl).hostname}: ${error instanceof Error ? error.message : '请求失败'}`)
    }
  }

  return new Response(`潘公子脚本所有来源均加载失败：${failures.join('；')}`, {
    status: 502,
    headers: { 'Cache-Control': 'no-store' },
  })
}
