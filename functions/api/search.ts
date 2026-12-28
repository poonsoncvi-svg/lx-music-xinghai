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

const SEARCH_ENDPOINTS = [
  "https://music-api.ucds.me/api",
  "https://music-api.gdstudio.xyz/api.php",
];

async function searchNetease(endpoint: string, keyword: string, page: number): Promise<GDSearchSong[]> {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    types: "search",
    source: "netease",
    name: keyword.slice(0, 60),
    count: "20",
    pages: String(page),
  }).toString();
  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": "Mozilla/5.0 (compatible; LXMusicXinghai/1.0)",
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) throw new Error("搜索服务返回格式异常");
  return payload as GDSearchSong[];
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const incoming = new URL(request.url);
  const keyword = (incoming.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get("page") ?? 1) || 1));
  if (!keyword) return Response.json({ error: "请输入歌曲名或歌手名" }, { status: 400 });
  if (keyword.length > 80) return Response.json({ error: "搜索关键词过长" }, { status: 400 });

  const failures: string[] = [];
  for (const endpoint of SEARCH_ENDPOINTS) {
    try {
      const payload = await searchNetease(endpoint, keyword, page);
      const tracks = payload.map((song) => {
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
        { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
      );
    } catch (error) {
      failures.push(`${new URL(endpoint).host}: ${error instanceof Error ? error.message : "请求失败"}`);
    }
  }

  return Response.json(
    { error: "网易云搜索服务暂时不可用：" + failures.join("；"), retryAfterSeconds: 60 },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } },
  );
};
