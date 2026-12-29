<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Disc3, Search, ListMusic, Heart, Clock3, Play, Pause, SkipBack, SkipForward, Radio, Waves, PlugZap } from 'lucide-vue-next'
import { XingHaiBridge, xinghaiFrameDocument, type XingHaiInit } from './services/xinghaiBridge'

type Track = { id: string; title: string; artist: string; album: string; source?: string; musicInfo?: Record<string, unknown> }
const keyword = ref('')
const selectedSource = ref('wy')
const sourceOptions = [
  { value: 'wy', label: '网易云' }, { value: 'tx', label: 'QQ音乐' },
  { value: 'kg', label: '酷狗' }, { value: 'kw', label: '酷我' }, { value: 'mg', label: '咪咕' },
]
const activeTab = ref<'discover' | 'library' | 'history'>('discover')
const isPlaying = ref(false)
const currentTrack = ref<Track | null>(null)
const tracks = ref<Track[]>([])
const jayFavorites = ref<Track[]>([])
const favoritesLoading = ref(false)
const visibleTracks = computed(() => activeTab.value === 'library' ? jayFavorites.value : filteredTracks.value)
const notice = ref('尚未连接潘公子插件')
const pluginStatus = ref('未连接')
const pluginSources = ref<string[]>([])
const pluginLogs = ref<string[]>([])
const connecting = ref(false)
const gdTesting = ref(false)
const sourceTesting = ref(false)
const sourceTestResults = ref<string[]>([])
const gdTestResult = ref('尚未测试 GD 接口')
const searching = ref(false)
const currentPage = ref(1)
const totalTracks = ref(0)
const pageSize = 20
const totalPages = computed(() => Math.max(1, Math.ceil(totalTracks.value / pageSize)))
const frame = ref<HTMLIFrameElement | null>(null)
const audioElement = ref<HTMLAudioElement | null>(null)
const audioUrl = ref('')
const neteaseEmbedUrl = ref('')
let bridge: XingHaiBridge | null = null

const filteredTracks = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return tracks.value
  return tracks.value.filter(t => [t.title, t.artist, t.album].some(v => v.toLowerCase().includes(q)))
})

async function loadJayChouFavorites() {
  favoritesLoading.value = true
  try {
    const response = await fetch('/api/search?q=' + encodeURIComponent('周杰伦') + '&page=1&source=wy')
    const result = await response.json() as { tracks?: Track[]; error?: string }
    if (!response.ok) throw new Error(result.error || '周杰伦歌曲加载失败')
    jayFavorites.value = (result.tracks ?? []).filter(track => track.artist.trim() === '周杰伦' && !/live|现场|演唱会|翻唱|cover|伴奏|remix|混音/i.test(track.title + ' ' + track.album)).slice(0, 30)
  } catch (error) {
    notice.value = '周杰伦收藏加载失败：' + (error instanceof Error ? error.message : '请稍后重试')
  } finally {
    favoritesLoading.value = false
  }
}

onMounted(() => { void loadJayChouFavorites() })

function onFrameLoad() {
  if (!frame.value || bridge) return
  bridge = new XingHaiBridge(frame.value, (data: XingHaiInit) => {
    pluginSources.value = Object.keys(data.sources ?? {})
    pluginStatus.value = '插件已初始化'
    notice.value = pluginSources.value.length
      ? `潘公子插件已注册：${pluginSources.value.join('、')}。播放解析仅由潘公子负责。`
      : '脚本已加载，但没有注册可用平台。'
  }, (message) => {
    pluginLogs.value = [...pluginLogs.value.slice(-7), message]
  })
  void connectXingHai()
}

async function connectXingHai() {
  if (!bridge) {
    notice.value = '隔离运行环境正在初始化，请稍后再试。'
    return
  }
  connecting.value = true
  pluginStatus.value = '正在连接'
  notice.value = '正在安全加载潘公子 v3.2.23 脚本…'
  try {
    await bridge.connect()
  } catch (error) {
    pluginStatus.value = '连接失败'
    notice.value = error instanceof Error ? error.message : '潘公子连接失败'
  } finally {
    connecting.value = false
  }
}

async function testGDConnection() {
  if (gdTesting.value) return
  gdTesting.value = true
  gdTestResult.value = '正在请求 GD（网易云歌曲 ID 116495）…'
  const started = performance.now()
  try {
    const target = new URL('https://music-api.gdstudio.xyz/api.php')
    target.search = new URLSearchParams({ types: 'url', source: 'netease', id: '116495', br: '320' }).toString()
    const response = await fetch('/api/xinghai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: target.toString(), options: { method: 'GET', headers: { accept: 'application/json' } } }),
      cache: 'no-store',
    })
    const elapsed = Math.round(performance.now() - started)
    const result = await response.json() as { body?: unknown; error?: string; statusCode?: number; headers?: Record<string, string> }
    const upstreamStatus = result.statusCode ?? response.status
    const bodyText = typeof result.body === 'string' ? result.body : JSON.stringify(result.body ?? result.error ?? '')
    const ray = result.headers?.['cf-ray'] ? '；CF-Ray=' + result.headers['cf-ray'] : ''
    const audio = result.body && typeof result.body === 'object' ? (result.body as Record<string, unknown>).url : undefined
    gdTestResult.value = '代理 HTTP ' + response.status + '；GD HTTP ' + upstreamStatus + '；耗时 ' + elapsed + 'ms' + ray + '；音频地址=' + (typeof audio === 'string' && audio ? '已返回' : '未返回') + '；响应=' + bodyText.slice(0, 220)
  } catch (error) {
    gdTestResult.value = '测试请求失败：' + (error instanceof Error ? error.message : String(error))
  } finally {
    gdTesting.value = false
  }
}

async function testAllSourcesWithoutGD() {
  if (sourceTesting.value) return
  if (!bridge || pluginStatus.value !== '插件已初始化') {
    notice.value = '请先连接潘公子音源，再运行五平台独立测试。'
    return
  }
  sourceTesting.value = true
  sourceTestResults.value = []
  notice.value = '正在逐个平台测试周杰伦歌曲；本轮已强制禁用 GD，网易云也不会回退到 GD。'
  bridge.setGdDisabled(true)
  try {
    for (const source of sourceOptions) {
      try {
        const searchResponse = await fetch('/api/search?q=' + encodeURIComponent('周杰伦') + '&page=1&source=' + encodeURIComponent(source.value), { cache: 'no-store' })
        const searchData = await searchResponse.json() as { tracks?: Track[]; error?: string }
        if (!searchResponse.ok) throw new Error(searchData.error || '搜索失败 HTTP ' + searchResponse.status)
        const track = (searchData.tracks ?? []).find(item => item.artist.trim() === '周杰伦') ?? searchData.tracks?.[0]
        if (!track?.musicInfo) throw new Error('搜索无可测试歌曲')
        const parsed = await bridge!.request('musicUrl', source.value, { type: '320k', musicInfo: track.musicInfo })
        const url = findPlayableUrl(parsed)
        if (!url) throw new Error('插件未返回有效 URL')
        const host = new URL(url).hostname
        sourceTestResults.value.push(source.label + '：成功（GD 已禁用）· ' + track.title + ' · ' + host)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sourceTestResults.value.push(source.label + '：失败 · ' + message.slice(0, 150))
      }
    }
    const passed = sourceTestResults.value.filter(line => line.includes('：成功')).length
    notice.value = '独立测试完成：' + passed + '/5 个音源在禁用 GD 的情况下返回了音频地址。'
  } finally {
    bridge?.setGdDisabled(false)
    sourceTesting.value = false
  }
}

async function loadSearchPage(page: number) {
  const query = keyword.value.trim()
  if (!query) {
    notice.value = '请输入歌曲名或歌手名'
    return
  }
  const safePage = Math.max(1, Math.min(totalPages.value, page))
  searching.value = true
  notice.value = `正在加载“${query}”第 ${safePage} 页…`
  try {
    const response = await fetch(`/api/search?q=${encodeURIComponent(query)}&page=${safePage}&source=${encodeURIComponent(selectedSource.value)}`)
    const result = await response.json() as { tracks?: Track[]; total?: number; page?: number; error?: string }
    if (!response.ok) throw new Error(result.error || `搜索请求失败（HTTP ${response.status}）`)
    tracks.value = result.tracks ?? []
    totalTracks.value = Number(result.total ?? tracks.value.length)
    currentPage.value = Number(result.page ?? safePage)
    notice.value = tracks.value.length
      ? `找到约 ${totalTracks.value} 首歌曲 · ${sourceOptions.find(item => item.value === selectedSource.value)?.label} · 第 ${currentPage.value}/${totalPages.value} 页。播放地址由潘公子解析。`
      : '这一页没有找到歌曲，请尝试其他关键词。'
  } catch (error) {
    notice.value = error instanceof Error ? error.message : '歌曲搜索失败，请稍后重试。'
  } finally {
    searching.value = false
  }
}

async function search() {
  currentPage.value = 1
  totalTracks.value = 0
  tracks.value = []
  await loadSearchPage(1)
}

function findPlayableUrl(value: unknown, depth = 0): string {
  if (depth > 5 || value == null) return ''
  if (typeof value === 'string') return value.trim().startsWith('http') ? value.trim() : ''
  if (Array.isArray(value)) {
    for (const item of value) { const found = findPlayableUrl(item, depth + 1); if (found) return found }
    return ''
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['url', 'playUrl', 'musicUrl', 'src', 'audioUrl', 'location']) {
      const candidate = record[key]
      if (typeof candidate === 'string' && candidate.trim().startsWith('http')) return candidate.trim()
    }
    for (const child of Object.values(record)) {
      if (child && typeof child === 'object') { const found = findPlayableUrl(child, depth + 1); if (found) return found }
    }
  }
  return ''
}

async function play(track: Track) {
  // Use NetEase's own embeddable player for NetEase tracks. This keeps playback
  // on the licensed provider instead of relying on unstable third-party URL parsers.
  if (track.source === 'wy' && /^\d+$/.test(track.id)) {
    currentTrack.value = track
    isPlaying.value = false
    audioUrl.value = ''
    neteaseEmbedUrl.value = 'https://music.163.com/outchain/player?type=2&id=' + encodeURIComponent(track.id) + '&auto=0&height=66'
    notice.value = '已载入网易云官方播放器。请点击播放器内的播放键；受版权限制的歌曲可能无法外链播放。'
    return
  }
  neteaseEmbedUrl.value = ''
  if (!bridge || !track.source || !track.musicInfo) { notice.value = '当前没有可供潘公子解析的歌曲信息。请先连接潘公子音源。'; return }
  currentTrack.value = track
  isPlaying.value = false
  notice.value = '正在通过潘公子解析《' + track.title + '》…'
  try {
    const result = await bridge.request('musicUrl', track.source, { type: '320k', musicInfo: track.musicInfo })
    const url = findPlayableUrl(result)
    if (!url) { notice.value = '潘公子已响应，但返回内容中没有识别到可播放地址。'; return }
    audioUrl.value = url
    if (!audioElement.value) throw new Error('音频播放器尚未就绪')
    audioElement.value.src = url
    audioElement.value.load()
    await audioElement.value.play()
    isPlaying.value = true
    notice.value = '正在播放《' + track.title + '》· 潘公子音源'
  } catch (error) {
    isPlaying.value = false
    notice.value = error instanceof Error ? '播放失败：' + error.message : '潘公子解析或播放失败，请稍后重试。'
  }
}

async function togglePlayback() {
  const audio = audioElement.value
  if (!audio || !audioUrl.value) return
  try {
    if (audio.paused) { await audio.play(); isPlaying.value = true }
    else { audio.pause(); isPlaying.value = false }
  } catch (error) {
    isPlaying.value = false
    notice.value = error instanceof Error ? '播放失败：' + error.message : '无法继续播放'
  }
}

function handleAudioError() {
  isPlaying.value = false
  notice.value = '音频加载失败：可能是潘公子地址失效、跨域限制或浏览器不支持该格式。'
}
onBeforeUnmount(() => bridge?.dispose())
</script>

<template>
  <main class="app-shell">
    <audio ref="audioElement" @ended="isPlaying = false" @pause="isPlaying = false" @playing="isPlaying = true" @error="handleAudioError" />
    <iframe ref="frame" class="plugin-frame" :srcdoc="xinghaiFrameDocument" sandbox="allow-scripts" title="潘公子插件隔离运行环境" @load="onFrameLoad"></iframe>
    <header class="topbar">
      <div class="brand-mark"><Waves :size="20" /></div>
      <div class="brand-copy">
        <strong>潘公子 <span>· 潘公子</span></strong>
        <small>ONE SOURCE. PURE MUSIC.</small>
      </div>
      <div class="source-pill"><i></i> 潘公子专属</div>
    </header>

    <section class="hero">
      <p class="eyebrow">YOUR MUSIC SPACE</p>
      <h1>潘公子的<br /><em>专属音乐空间。</em></h1>
      <p class="hero-sub">为喜欢的旋律留一个位置 · 潘公子专属音源</p>
      <div class="source-select-wrap">
        <label for="music-source">搜索音源</label>
        <select id="music-source" v-model="selectedSource" :disabled="searching">
          <option v-for="source in sourceOptions" :key="source.value" :value="source.value">{{ source.label }}</option>
        </select>
      </div>
      <div class="search-box">
        <Search :size="19" />
        <input v-model="keyword" placeholder="搜索歌曲、歌手或专辑" @keydown.enter="search" />
        <button :disabled="searching" @click="search">{{ searching ? '搜索中…' : '搜索' }}</button>
      </div>
    </section>

    <section class="section-heading">
      <div>
        <p class="eyebrow">YOUR COLLECTION</p>
        <h2>{{ activeTab === 'discover' ? '音乐空间' : activeTab === 'library' ? '我的收藏' : '最近播放' }}</h2>
      </div>
      <span class="count">{{ activeTab === 'library' ? jayFavorites.length : totalTracks || filteredTracks.length }} 首</span>
    </section>

    <nav class="tabs" aria-label="音乐导航">
      <button :class="{ active: activeTab === 'discover' }" @click="activeTab = 'discover'"><Disc3 :size="16" />发现</button>
      <button :class="{ active: activeTab === 'library' }" @click="activeTab = 'library'"><Heart :size="16" />收藏</button>
      <button :class="{ active: activeTab === 'history' }" @click="activeTab = 'history'"><Clock3 :size="16" />最近</button>
    </nav>

    <section v-if="activeTab === 'library'" class="library-intro">
      <div><Heart :size="18" /><b>周杰伦 · 个人作品精选</b></div>
      <p>{{ favoritesLoading ? '正在整理周杰伦的个人歌曲…' : '已筛选周杰伦本人演唱，排除现场、翻唱和伴奏版本。' }}</p>
      <button v-if="!favoritesLoading && !jayFavorites.length" @click="loadJayChouFavorites">重新加载歌曲</button>
    </section>
    <section v-else class="empty-state">
      <div class="empty-disc"><Radio :size="34" /></div>
      <h3>潘公子音源连接</h3>
      <p>{{ notice }}</p>
      <details v-if="pluginLogs.length" class="plugin-diagnostics">
        <summary>初始化诊断日志（{{ pluginLogs.length }}）</summary>
        <ul><li v-for="(line, index) in pluginLogs" :key="index">{{ line }}</li></ul>
      </details>
      <span class="status-line"><i></i> {{ pluginStatus }} · {{ pluginSources.length ? '平台：' + pluginSources.join(' / ') : '潘公子 v3.2.23' }}</span>
      <button class="connect-button" :disabled="connecting" @click="connectXingHai">
        <PlugZap :size="16" />{{ connecting ? '连接中…' : '连接潘公子音源' }}
      </button>
      <button class="connect-button" :disabled="gdTesting" @click="testGDConnection">{{ gdTesting ? "测试中…" : "独立测试 GD 接口" }}</button>
      <button class="connect-button" :disabled="sourceTesting || connecting" @click="testAllSourcesWithoutGD">{{ sourceTesting ? "五平台测试中…" : "一键测试五平台（禁用 GD）" }}</button>
      <ul v-if="sourceTestResults.length" class="plugin-diagnostics"><li v-for="line in sourceTestResults" :key="line">{{ line }}</li></ul>
      <p class="gd-test-result" aria-live="polite">{{ gdTestResult }}</p>
    </section>

    <section v-if="visibleTracks.length" class="track-list">
      <button v-for="track in visibleTracks" :key="track.id" class="track-row" @click="play(track)">
        <span class="track-art"><Disc3 :size="20" /></span>
        <span class="track-meta"><b>{{ track.title }}</b><small>{{ track.artist }} · {{ track.album }}</small></span>
        <Play :size="17" />
      </button>
    </section>

    <section v-if="neteaseEmbedUrl" class="official-player" aria-label="网易云官方在线播放器">
      <p>网易云官方播放器 · 由网易云提供音频</p>
      <iframe :src="neteaseEmbedUrl" title="网易云音乐在线播放" width="100%" height="86" frameborder="0" allow="autoplay; encrypted-media; fullscreen" referrerpolicy="strict-origin-when-cross-origin"></iframe>
      <p><a :href="neteaseEmbedUrl" target="_blank" rel="noopener noreferrer">如果播放器没反应，点此在 Safari 新页面打开网易云播放器</a></p>
    </section>

    <footer class="player-bar">
      <div class="now-playing">
        <div class="mini-art"><Disc3 :size="20" /></div>
        <div><b>{{ currentTrack?.title ?? '尚未播放' }}</b><small>{{ currentTrack?.artist ?? '连接潘公子后开始播放' }}</small></div>
      </div>
      <div class="player-controls">
        <button aria-label="上一首" disabled><SkipBack :size="19" /></button>
        <button class="play-button" aria-label="播放或暂停" :disabled="!currentTrack" @click="togglePlayback">
          <Pause v-if="isPlaying" :size="19" /><Play v-else :size="19" />
        </button>
        <button aria-label="下一首" disabled><SkipForward :size="19" /></button>
      </div>
      <div class="queue-icon"><ListMusic :size="20" /></div>
    </footer>
    <div class="safe-area"></div>
  </main>
</template>