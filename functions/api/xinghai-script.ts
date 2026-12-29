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
      const script = await response.text()
      if (!script.trim() || !script.includes("const SCRIPT_VERSION = 'v3.2.23'")) {
        failures.push(`${new URL(sourceUrl).hostname}: 不是预期的 XingHai v3.2.23 脚本`)
        continue
      }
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
