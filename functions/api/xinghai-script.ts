const SOURCE_URLS = [
  // Prefer the publicly maintained fallback; its JavaScript syntax was verified.
  // The primary host's current response triggers an opaque Safari Script error.
  'https://raw.githubusercontent.com/cdyUuu/lx-music-xinghai-source/main/xinghai-music-source.js',
  'https://lx.liurr.dynv6.net:9528/lx-dfb2e9/s/xinghai.js',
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
      const script = await response.text()
      if (!script.trim() || !script.includes('XingHaiMusicSource')) {
        failures.push(`${new URL(sourceUrl).hostname}: 返回内容不是有效的潘公子脚本`)
        continue
      }
      return new Response(script, {
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-XingHai-Script-Source': new URL(sourceUrl).hostname,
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
