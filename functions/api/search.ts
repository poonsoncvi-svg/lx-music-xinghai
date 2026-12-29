interface Env {}

type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  source: string;
  musicInfo: Record<string, unknown>;
};

type SongLike = Record<string, any>;

function jayRank(track: Track): number {
  const solo = track.artist.trim() === "周杰伦";
  const live = /live|现场|演唱会|翻唱|cover|伴奏|remix|混音/i.test(track.title + " " + track.album);
  return (solo ? 100 : track.artist.includes("周杰伦") ? 35 : 0) - (live ? 80 : 0);
}

function makeTrack(id: unknown, title: unknown, artist: unknown, album: unknown, source: string, musicInfo: Record<string, unknown>): Track | null {
  const safeId = String(id ?? "").trim();
  if (!safeId) return null;
  return {
    id: safeId,
    title: String(title ?? "未知歌曲"),
    artist: String(artist ?? "未知歌手"),
    album: String(album ?? ""),
    source,
    musicInfo: { id: safeId, name: String(title ?? ""), singer: String(artist ?? ""), albumName: String(album ?? ""), ...musicInfo },
  };
}

async function fetchJson(url: string, init?: RequestInit): Promise<any> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`上游搜索 HTTP ${response.status}`);
  return response.json();
}

async function searchNetease(keyword: string, page: number): Promise<{ tracks: Track[]; total: number }> {
  const limit = 100;
  const body = new URLSearchParams({
    s: keyword.slice(0, 60), type: "1", offset: String((page - 1) * limit),
    limit: String(limit), total: "true", csrf_token: "",
  });
  const payload = await fetchJson("https://music.163.com/api/cloudsearch/pc", {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://music.163.com",
      Referer: "https://music.163.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    },
    body: body.toString(),
  });
  if (payload?.code !== 200 || !Array.isArray(payload?.result?.songs)) throw new Error(`网易云搜索状态异常：${payload?.code ?? "无数据"}`);
  const tracks = payload.result.songs.map((song: SongLike) => {
    const artists = (song.ar ?? song.artists ?? []).map((a: SongLike) => a.name).filter(Boolean).join(" / ");
    const album = song.al?.name ?? song.album?.name ?? song.album ?? "";
    return makeTrack(song.id, song.name, artists, album, "wy", { id: String(song.id ?? "") });
  }).filter(Boolean) as Track[];
  return { tracks, total: Number(payload.result.songCount ?? tracks.length) };
}

async function searchQQ(keyword: string, page: number): Promise<{ tracks: Track[]; total: number }> {
  // QQ Music's old c.y.qq.com endpoint is increasingly unstable. Try both
  // current musicu gateways with the desktop search payload before legacy fallback.
  let list: SongLike[] = [];
  let total = 0;
  const failures: string[] = [];
  const requestBody = {
    comm: { ct: "19", cv: "1873", uin: "0" },
    req_1: {
      method: "DoSearchForQQMusicDesktop",
      module: "music.search.SearchCgiService",
      param: { grp: 1, num_per_page: 20, page_num: page, query: keyword, search_type: 0 },
    },
  };

  for (const endpoint of [
    "https://u.y.qq.com/cgi-bin/musicu.fcg",
    "https://u6.y.qq.com/cgi-bin/musicu.fcg",
  ]) {
    try {
      const payload = await fetchJson(endpoint, {
        method: "POST",
        headers: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          Referer: "https://y.qq.com/",
          Origin: "https://y.qq.com",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        },
        body: JSON.stringify(requestBody),
      });
      const root = payload?.req_1?.data?.body?.song ?? payload?.["music.search.SearchCgiService"]?.data?.body?.song;
      list = Array.isArray(root?.list) ? root.list : [];
      total = Number(root?.totalnum ?? list.length);
      if (list.length) break;
      const code = payload?.req_1?.code ?? payload?.["music.search.SearchCgiService"]?.code ?? payload?.code;
      failures.push(`${new URL(endpoint).hostname}: HTTP 200 但无歌曲列表${code == null ? "" : `（code=${code}）`}`);
    } catch (error) {
      failures.push(`${new URL(endpoint).hostname}: ${error instanceof Error ? error.message : "请求失败"}`);
    }
  }

  if (!list.length) {
    try {
      const url = new URL("https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp");
      url.search = new URLSearchParams({ w: keyword, format: "json", p: String(page), n: "20", aggr: "1", lossless: "1", cr: "1", new_json: "1" }).toString();
      const payload = await fetchJson(url.toString(), {
        headers: { Referer: "https://y.qq.com/", "User-Agent": "Mozilla/5.0" },
      });
      const root = payload?.data ?? payload;
      list = root?.song?.list ?? [];
      total = Number(root?.song?.totalnum ?? list.length);
      if (!list.length) failures.push("旧版接口 HTTP 200 但未返回歌曲列表");
    } catch (error) {
      failures.push(`旧版接口：${error instanceof Error ? error.message : "请求失败"}`);
    }
  }

  if (!list.length) throw new Error(`QQ 搜索接口均未返回歌曲：${failures.join("；").slice(0, 260)}`);
  const tracks = list.map((song: SongLike) => {
    const artist = (song.singer ?? []).map((a: SongLike) => a.name).filter(Boolean).join(" / ");
    const album = song.album?.name ?? song.albumname ?? "";
    const id = song.mid ?? song.songmid ?? song.songid;
    return makeTrack(id, song.name ?? song.songname, artist, album, "tx", {
      id: String(id ?? ""), songmid: String(id ?? ""),
      interval: String(song.interval ?? ""), albumName: String(album),
    });
  }).filter(Boolean) as Track[];
  return { tracks, total: total || tracks.length };
}

async function searchKugou(keyword: string, page: number): Promise<{ tracks: Track[]; total: number }> {
  const url = new URL("https://songsearch.kugou.com/song_search_v2");
  url.search = new URLSearchParams({ keyword, page: String(page), pagesize: "20", platform: "WebFilter", format: "json" }).toString();
  const payload = await fetchJson(url.toString(), { headers: { Referer: "https://www.kugou.com/", "User-Agent": "Mozilla/5.0" } });
  const root = payload?.data ?? {};
  const tracks = (root.info ?? []).map((song: SongLike) => {
    const title = song.songname ?? song.filename ?? "";
    const artist = song.singername ?? "";
    return makeTrack(song.hash, title, artist, song.album_name ?? "", "kg", {
      hash: String(song.hash ?? ""), albumId: String(song.album_id ?? ""),
      _types: song._types ?? {},
    });
  }).filter(Boolean) as Track[];
  return { tracks, total: Number(root.total ?? tracks.length) };
}

async function searchKuwo(keyword: string, page: number): Promise<{ tracks: Track[]; total: number }> {
  const url = new URL("https://www.kuwo.cn/api/www/search/searchMusicBykeyWord");
  url.search = new URLSearchParams({ key: keyword, pn: String(page), rn: "20", httpsStatus: "1" }).toString();
  const payload = await fetchJson(url.toString(), { headers: { Referer: "https://www.kuwo.cn/", "User-Agent": "Mozilla/5.0" } });
  const root = payload?.data ?? {};
  const tracks = (root.list ?? []).map((song: SongLike) => {
    const id = song.rid ?? song.musicrid ?? song.id;
    return makeTrack(id, song.name, song.artist, song.album, "kw", {
      id: String(id ?? ""), songmid: String(id ?? ""),
      interval: String(song.duration ?? ""),
    });
  }).filter(Boolean) as Track[];
  return { tracks, total: Number(root.total ?? tracks.length) };
}

async function searchMigu(keyword: string, page: number): Promise<{ tracks: Track[]; total: number }> {
  const url = new URL("https://c.musicapp.migu.cn/v1.0/content/search_all.do");
  url.search = new URLSearchParams({
    text: keyword, pageNo: String(page), pageSize: "20", isCopyright: "1", sort: "1",
    searchSwitch: JSON.stringify({ song: 1, album: 0, singer: 0, tagSong: 1, mvSong: 0, bestShow: 1 }),
  }).toString();
  const payload = await fetchJson(url.toString(), { headers: { Referer: "https://h5.nf.migu.cn/", "User-Agent": "Mozilla/5.0" } });
  const root = payload?.songResultData ?? {};
  const tracks = (root.result ?? []).map((song: SongLike) => {
    const artist = (song.singers ?? []).map((a: SongLike) => a.name).filter(Boolean).join(" / ");
    const copyrightId = String(song.copyrightId ?? "");
    return makeTrack(copyrightId, song.name, artist, song.albums?.[0]?.name ?? "", "mg", {
      id: copyrightId, songmid: copyrightId, copyrightId, contentId: String(song.contentId ?? ""),
    });
  }).filter(Boolean) as Track[];
  return { tracks, total: Number(root.totalCount ?? tracks.length) };
}

const SEARCHERS: Record<string, (keyword: string, page: number) => Promise<{ tracks: Track[]; total: number }>> = {
  wy: searchNetease, tx: searchQQ, kg: searchKugou, kw: searchKuwo, mg: searchMigu,
};
const SOURCE_NAMES: Record<string, string> = { wy: "网易云", tx: "QQ音乐", kg: "酷狗", kw: "酷我", mg: "咪咕" };

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const incoming = new URL(request.url);
  const keyword = (incoming.searchParams.get("q") ?? "").trim();
  const source = incoming.searchParams.get("source") ?? "wy";
  const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get("page") ?? 1) || 1));
  if (!keyword) return Response.json({ error: "请输入歌曲名或歌手名" }, { status: 400 });
  if (keyword.length > 80) return Response.json({ error: "搜索关键词过长" }, { status: 400 });
  const searcher = SEARCHERS[source];
  if (!searcher) return Response.json({ error: "不支持的搜索音源" }, { status: 400 });
  try {
    const result = await searcher(keyword, page);
    const tracks = result.tracks.sort((a, b) => jayRank(b) - jayRank(a));
    return Response.json(
      { tracks, total: result.total, page, source, sourceName: SOURCE_NAMES[source] },
      { headers: { "Cache-Control": "public, max-age=30, s-maxage=30" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "请求失败";
    const isRateLimited = message.includes("429");
    return Response.json(
      { error: `${SOURCE_NAMES[source]}搜索暂时不可用：${message}`, retryAfterSeconds: isRateLimited ? 120 : 30 },
      { status: isRateLimited ? 429 : 502, headers: { "Cache-Control": "no-store", "Retry-After": isRateLimited ? "120" : "30" } },
    );
  }
};
