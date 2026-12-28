interface Env {}

type QQSearchSong = {
  id?: number
  mid?: string
  name?: string
  title?: string
  singer?: Array<{ id?: number; mid?: string; name?: string }>
  album?: { id?: number; mid?: string; name?: string }
  interval?: number
  file?: Record<string, unknown>
}

function readSongList(payload: any): { list: QQSearchSong[]; total: number } {
  const candidates = [
    payload?.music?.['search.SearchCgiService']?.data?.body?.song,
    payload?.['music.search.SearchCgiService']?.data?.body?.song,
    payload?.req_0?.data?.body?.song,
    payload?.req_1?.data?.body?.song,
    payload?.req?.data?.body?.song,
    payload?.data?.body?.song,
    payload?.data?.song,
  ]
  const song = candidates.find((value) => value && Array.isArray(value.list))
  return song ? { list: song.list, total: Number(song.total ?? song.sum ?? 0) } : { list: [], total: 0 }
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  try {
    const incoming = new URL(request.url)
    const keyword = (incoming.searchParams.get('q') ?? '').trim()
    const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get('page') ?? 1) || 1))
    if (!keyword) return Response.json({ error: '请输入歌曲名或歌手名' }, { status: 400 })
    if (keyword.length > 80) return Response.json({ error: '搜索关键词过长' }, { status: 400 })

    const data = {
      'music.search.SearchCgiService': {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: {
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
      return Response.json({ error: `QQ 音乐搜索服务返回 HTTP ${upstream.status}` }, { status: 502 })
    }
    const payload = await upstream.json() as any
    const { list, total } = readSongList(payload)
    const tracks = list.map((song) => {
      const singers = Array.isArray(song.singer) ? song.singer.map((item) => item.name).filter(Boolean) : []
      const albumName = song.album?.name ?? ''
      const songmid = song.mid ?? ''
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
    return Response.json({ tracks, total, page }, {
      headers: { 'Cache-Control': 'public, max-age=30' },
    })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'QQ 音乐搜索失败' }, { status: 502 })
  }
}
