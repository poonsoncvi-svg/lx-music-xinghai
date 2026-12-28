interface Env {}

type QQSearchSong = {
  id?: number | string; mid?: string; songmid?: string; name?: string; title?: string;
  singer?: Array<{ id?: number; mid?: string; name?: string }>;
  album?: { id?: number; mid?: string; name?: string };
  interval?: number; interval_ms?: number; [key: string]: unknown;
}

function readSongList(payload: any) {
  const candidates: Array<[string, any]> = [
    ['request.data.body.item_song', payload?.request?.data?.body?.item_song],
    ['request.data.body.song.list', payload?.request?.data?.body?.song?.list],
    ['request.body.item_song', payload?.request?.body?.item_song],
    ['req_0.data.body.item_song', payload?.req_0?.data?.body?.item_song],
    ['req_0.data.body.song.list', payload?.req_0?.data?.body?.song?.list],
    ['req.data.body.item_song', payload?.req?.data?.body?.item_song],
    ['music.search.SearchCgiService', payload?.['music.search.SearchCgiService']?.data?.body?.song?.list],
    ['data.body.item_song', payload?.data?.body?.item_song],
    ['data.body.song.list', payload?.data?.body?.song?.list],
  ];
  const found = candidates.find(([, value]) => Array.isArray(value));
  const list = (found?.[1] ?? []) as QQSearchSong[];
  const block = payload?.request;
  const body = block?.data?.body ?? block?.body;
  return {
    list,
    total: Number(body?.song?.total ?? body?.song?.sum ?? body?.total ?? list.length),
    debug: {
      topLevelKeys: Object.keys(payload ?? {}).slice(0, 20),
      requestCode: block?.code ?? null,
      requestKeys: Object.keys(block ?? {}).slice(0, 20),
      requestDataKeys: Object.keys(block?.data ?? {}).slice(0, 20),
      bodyKeys: Object.keys(body ?? {}).slice(0, 30),
      itemSongCount: Array.isArray(body?.item_song) ? body.item_song.length : null,
      matchedPath: found?.[0] ?? null,
      rawListCount: list.length,
      firstSongKeys: list[0] ? Object.keys(list[0]).slice(0, 30) : [],
    },
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  try {
    const incoming = new URL(request.url);
    const keyword = (incoming.searchParams.get('q') ?? '').trim();
    const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get('page') ?? 1) || 1));
    const debugMode = incoming.searchParams.get('debug') === '1';
    if (!keyword) return Response.json({ error: '请输入歌曲名或歌手名' }, { status: 400 });
    if (keyword.length > 80) return Response.json({ error: '搜索关键词过长' }, { status: 400 });

    // Desktop anonymous search_type=0 is currently rejected (business code 2001).
    // Switch to QQ Music Lite mobile search, whose anonymous song search uses type 7.
    const data = {
      comm: {
        ct: 11, cv: '1003006', v: '1003006', tmeAppID: 'qqmusiclight',
        uid: '0', udid: '0', tmeLoginType: '0', tmeLoginMethod: '0',
      },
      request: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicLite',
        param: {
          search_id: String(Date.now()),
          remoteplace: 'search.android.keyboard',
          query: keyword.slice(0, 60),
          search_type: 7,
          num_per_page: 20,
          page_num: page,
          highlight: 0,
          nqc_flag: 0,
          page_id: 1,
          grp: 1,
        },
      },
    };
    const upstream = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent': 'Mozilla/5.0 (Linux; Android 15; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      },
      body: JSON.stringify(data),
    });
    if (!upstream.ok) {
      return Response.json({
        error: `QQ 音乐搜索服务返回 HTTP ${upstream.status}`,
        ...(debugMode ? { debug: { upstreamStatus: upstream.status, contentType: upstream.headers.get('content-type') } } : {}),
      }, { status: 502 });
    }
    const raw = await upstream.text();
    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      return Response.json({
        error: 'QQ 音乐搜索服务没有返回有效 JSON',
        ...(debugMode ? { debug: { upstreamStatus: upstream.status, contentType: upstream.headers.get('content-type'), responsePreview: raw.slice(0, 300) } } : {}),
      }, { status: 502 });
    }
    const { list, total, debug } = readSongList(payload);
    const tracks = list.map((song) => {
      const singers = Array.isArray(song.singer) ? song.singer.map((item) => item.name).filter(Boolean) : [];
      const albumName = song.album?.name ?? '';
      const songmid = song.mid ?? song.songmid ?? '';
      const title = song.title ?? song.name ?? '未知歌曲';
      return {
        id: songmid || String(song.id ?? ''),
        title,
        artist: singers.join(' / ') || '未知歌手',
        album: albumName,
        source: 'tx',
        musicInfo: {
          id: songmid || String(song.id ?? ''), songmid, name: title,
          singer: singers.join(' / '), albumName,
          interval: song.interval ?? (typeof song.interval_ms === 'number' ? Math.round(song.interval_ms / 1000) : 0),
        },
      };
    }).filter((track) => track.id && track.musicInfo.songmid);
    const businessCode = payload?.request?.code ?? payload?.req_0?.code ?? payload?.code ?? null;
    return Response.json({
      tracks, total, page,
      ...(debugMode ? { debug: {
        upstreamStatus: upstream.status,
        contentType: upstream.headers.get('content-type'),
        businessCode, ...debug, mappedTrackCount: tracks.length,
      } } : {}),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'QQ 音乐搜索失败' }, { status: 502 });
  }
};
