const SOURCE_URL = 'https://lx.liurr.dynv6.net:9528/lx-dfb2e9/s/xinghai.js'

export const onRequestGet: PagesFunction = async () => {
  try {
    const response = await fetch(SOURCE_URL, {
      headers: { 'Accept': 'application/javascript, text/javascript, */*' },
      redirect: 'manual',
    })
    if (response.status >= 300 && response.status < 400) {
      return new Response('星海脚本地址发生重定向，已按安全策略停止加载', { status: 502 })
    }
    if (!response.ok) {
      return new Response('无法从星海脚本地址取得脚本', { status: 502 })
    }
    const script = await response.text()
    if (!script.trim() || !script.includes('XingHaiMusicSource')) {
      return new Response('返回内容不像星海音源脚本，已停止加载', { status: 502 })
    }
    return new Response(script, {
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    return new Response(
      error instanceof Error ? `星海脚本抓取失败：${error.message}` : '星海脚本抓取失败',
      { status: 502 },
    )
  }
}
