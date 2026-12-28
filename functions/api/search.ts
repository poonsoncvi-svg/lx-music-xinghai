interface Env {}

type GDSearchSong = {
  id?: string | number;
  name?: string;
  artist?: string[] | string;
  album?: string;
  source?: string;
};

function artistsText(value: GDSearchSong["artist"]): string {
  if (Array.isArray(value)) return value.filter(Boolean).join(" / ");
  return typeof value === "string" ? value : "未知歌手";
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  try {
    const incoming = new URL(request.url);
    const keyword = (incoming.searchParams.get("q") ?? "").trim();
    const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get("page") ?? 1) || 1));
    if (!keyword) return Response.json({ error: "请输入歌曲名或歌手名" }, { status: 400 });
    if (keyword.length > 80) return Response.json({ error: "搜索关键词过长" }, { status: 400 });

    // 星海的 wy 平台需要网易云真实曲目 ID；这里只搜索元数据，不请求播放地址。
    const params = new URLSearchParams({
      types: "search",
      source: "netease",
      name: keyword.slice(0, 60),
      count: "20",
      pages: String(page),
    });
    const upstream = await fetch("https://music-api.gdstudio.xyz/api.php?" + params.toString(), {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      return Response.json({ error: `网易云搜索服务返回 HTTP ${upstream.status}` }, { status: 502 });
    }
    const payload: unknown = await upstream.json();
    if (!Array.isArray(payload)) {
      return Response.json({ error: "网易云搜索服务返回格式异常" }, { status: 502 });
    }
    const tracks = (payload as GDSearchSong[]).map((song) => {
      const id = String(song.id ?? "");
      const title = String(song.name ?? "未知歌曲");
      const artist = artistsText(song.artist);
      const album = String(song.album ?? "");
      return {
        id,
        title,
        artist,
        album,
        source: "wy",
        musicInfo: {
          id,
          name: title,
          singer: artist,
          albumName: album,
        },
      };
    }).filter((track) => track.id);
    return Response.json(
      { tracks, total: tracks.length, page, source: "wy", sourceName: "网易云音乐" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "网易云搜索失败" },
      { status: 502 },
    );
  }
};
