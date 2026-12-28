interface Env {}

type NeteaseSong = {
  id?: string | number;
  name?: string;
  ar?: Array<{ name?: string }>;
  artists?: Array<{ name?: string }>;
  al?: { name?: string };
  album?: { name?: string } | string;
  alia?: string[];
};

function artistNames(song: NeteaseSong): string[] {
  const artists = song.ar ?? song.artists ?? [];
  return artists.map((artist) => artist?.name?.trim()).filter((name): name is string => Boolean(name));
}

function artistsText(song: NeteaseSong): string {
  const names = artistNames(song);
  return names.length ? names.join(" / ") : "未知歌手";
}

function albumText(song: NeteaseSong): string {
  if (typeof song.al?.name === "string") return song.al.name;
  if (typeof song.album === "string") return song.album;
  if (song.album && typeof song.album === "object" && typeof song.album.name === "string") {
    return song.album.name;
  }
  return "";
}

function isLiveOrCover(song: NeteaseSong): boolean {
  const text = [song.name ?? "", albumText(song), ...(song.alia ?? [])].join(" ");
  return /live|现场|演唱会|翻唱|cover|伴奏|remix|混音/i.test(text);
}

function rankSong(song: NeteaseSong): number {
  const names = artistNames(song);
  const exactSoloArtist = names.length === 1 && names[0] === "周杰伦";
  const hasJayChou = names.includes("周杰伦");
  let score = exactSoloArtist ? 100 : hasJayChou ? 35 : 0;
  if (isLiveOrCover(song)) score -= 80;
  return score;
}

async function searchNetease(keyword: string, page: number): Promise<{ songs: NeteaseSong[]; total: number }> {
  // Fetch a wider candidate window so studio solo recordings can be ranked ahead of live/collaborative results.
  const limit = 100;
  const body = new URLSearchParams({
    s: keyword.slice(0, 60),
    type: "1",
    offset: String((page - 1) * limit),
    limit: String(limit),
    total: "true",
    csrf_token: "",
  });

  const response = await fetch("https://music.163.com/api/cloudsearch/pc", {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://music.163.com",
      Referer: "https://music.163.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(12000),
  });

  if (!response.ok) throw new Error(`网易云网页搜索 HTTP ${response.status}`);

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") throw new Error("网易云搜索返回格式异常");

  const root = payload as {
    code?: number;
    result?: { songs?: NeteaseSong[]; songCount?: number };
  };

  if (root.code !== 200) throw new Error(`网易云搜索状态码 ${String(root.code ?? "未知")}`);
  if (!Array.isArray(root.result?.songs)) throw new Error("网易云搜索没有返回歌曲列表");

  return {
    songs: root.result.songs,
    total: Number(root.result.songCount ?? root.result.songs.length),
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const incoming = new URL(request.url);
  const keyword = (incoming.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Math.min(100, Number(incoming.searchParams.get("page") ?? 1) || 1));

  if (!keyword) return Response.json({ error: "请输入歌曲名或歌手名" }, { status: 400 });
  if (keyword.length > 80) return Response.json({ error: "搜索关键词过长" }, { status: 400 });

  try {
    const result = await searchNetease(keyword, page);
    const rankedSongs = [...result.songs].sort((a, b) => rankSong(b) - rankSong(a));
    const tracks = rankedSongs.map((song) => {
      const id = String(song.id ?? "");
      const title = String(song.name ?? "未知歌曲");
      const artist = artistsText(song);
      const album = albumText(song);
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
    }).filter((track) => track.id).slice(0, 20);

    return Response.json(
      { tracks, total: result.total, page, source: "wy", sourceName: "网易云音乐" },
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "请求失败";
    const isRateLimited = message.includes("429");
    return Response.json(
      {
        error: `网易云官方搜索暂时不可用：${message}`,
        retryAfterSeconds: isRateLimited ? 120 : 30,
      },
      {
        status: isRateLimited ? 429 : 502,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": isRateLimited ? "120" : "30",
        },
      },
    );
  }
};
