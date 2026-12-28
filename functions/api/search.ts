interface Env {}

type QQSearchSong = {
  id?: number
  mid?: string
  songmid?: string
  name?: string
  title?: string
  singer?: Array<{ id?: number; mid?: string; name?: string }>
  album?: { id?: number; mid?: string; name?: string }
  interval?: number
  file?: Record<string, unknown>
}

function readSongList(payload: any): {
  list: QQSearchSong[]
  total: number
  debug: Record<string, unknown>
} {
  const candidates: Array<[string, any]> = [
    ['req_0.data.body.song', payload?.req_0?.data?.body?.song],
    ['req_0.data.body.item_song', payload?.req_0?.data?.body?.item_song],
    ['req_1.data.body.song', payload?.req_1?.data?.body?.song],
    ['req.data.body.song', payload?.req?.data?.body?.song],
    ['music.search.SearchCgiService', payload?.music?.['search.SearchCgiService']?.data?.body?.song],
    ['music.search.SearchCgiService.root', payload?.['music.search.SearchCgiService']?.data?.body?.song],
    ['data.body.song', payload?.data?.body?.song],
    ['data.song', payload?.data?.song],
  ]
  const found = candidates.find(([, value]) =>
    value && (Array.isArray(value.list) || Array.isArray(value.songlist) || Array.isArray(value.itemlist))
  )
  const value = found?.[1]
  const list = value ? (value.list ?? value.songlist ?? value.itemlist) as QQSearchSong[] : []
  const req0 = payload?.req_0
  const req0Data = req0?.data
  const body = req0Data?.body
  return {
    list,
    total: Number(value?.total ?? value?.sum ?? value?.count ?? list.length),
    debug: {
      topLevelKeys: Object.keys(payload ?? {}).slice(0, 20),
      req0Code: req0?.code ?? null,
      req0Message: req0?.message ?? req0?.msg ?? null,
      req0Keys: Object.keys(req0 ?? {}).slice(0, 20),
      req0DataKeys: Object.keys(req0Data ?? {}).slice(0, 20),
      bodyKeys: Object.keys(body ?? {}).slice(0, 30),
      songKeys: Object.keys(body?.song ?? {}).slice(0, 20),
      matchedPath: found?.[0] ?? null,
      rawListCount: list.length,
      firstSongKeys: list[0] ? Object.keys(list[0]).slice(0, 30) : [],
    },
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  try {
    const incoming = new URL(request.url)
    const keyword = (incoming.searchParams.get('q') ?? '').trim()
    const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get('page') ?? 1) || 1))
    const debugMode = incoming.searchParams.get('debug') === '1'
    if (!keyword) return Response.json({ error: '请输入歌曲名或歌手名' }, { status: 400 })
    if (keyword.length > 80) return Response.json({ error: '搜索关键词过长' }, { status: 400 })

    const data = {
      req_0: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: {
          grp: 1,
          search_type: 0,
          query: keyword,
          page_num: page,
          num_per_page: 20,
        },
      },
    }
    const upstreamUrl = new URL('https://u.y.qq.com/cgi-bin/musicu.fcg')
    upstreamUrl.searchParams.set('data', JSON.stringify(data))
    const upstream = await fetch(upstreamUrl.toString(), {
      headers: {
        Accept: 'application/json',
        Referer: 'https://y.qq.com/',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      },
      redirect: 'manual',
    })
    if (!upstream.ok) {
      return Response.json({
        error: `QQ 音乐搜索服务返回 HTTP ${upstream.status}`,
        ...(debugMode ? { debug: { upstreamStatus: upstream.status, contentType: upstream.headers.get('content-type') } } : {}),
      }, { status: 502 })
    }
    const raw = await upstream.text()
    let payload: any
    try {
      payload = JSON.parse(raw)
    } catch {
      return Response.json({
        error: 'QQ 音乐搜索服务没有返回有效 JSON',
        ...(debugMode ? { debug: { upstreamStatus: upstream.status, contentType: upstream.headers.get('content-type'), responsePreview: raw.slice(0, 300) } } : {}),
      }, { status: 502 })
    }
    const { list, total, debug } = readSongList(payload)
    const tracks = list.map((song) => {
      const singers = Array.isArray(song.singer) ? song.singer.map((item) => item.name).filter(Boolean) : []
      const albumName = song.album?.name ?? ''
      const songmid = song.mid ?? song.songmid ?? ''
      return {
        id: songmid || String(song.id ?? ''),
        title: song.name ?? song.title ?? '未知歌曲',
        artist: singers.join(' / ') || '未知歌手',
        album: albumName,
        source: 'tx',
        musicInfo: {
          id: songmid || String(song.id ?? ''),
          songmid,
          name: song.name ?? song.title ?? '',
          singer: singers.join(' / '),
          albumName,
          interval: song.interval ?? 0,
        },
      }
    }).filter((track) => track.id && track.musicInfo.songmid)
    return Response.json({
      tracks,
      total,
      page,
      ...(debugMode ? { debug: {
        upstreamStatus: upstream.status,
        contentType: upstream.headers.get('content-type'),
        ...debug,
        mappedTrackCount: tracks.length,
      } } : {}),
    }, {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'QQ 音乐搜索失败' }, { status: 502 })
  }
}
