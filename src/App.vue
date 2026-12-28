<script setup lang="ts">
import { computed, ref } from 'vue'
import { Disc3, Search, ListMusic, Heart, Clock3, Play, Pause, SkipBack, SkipForward, Radio, Waves } from 'lucide-vue-next'

type Track = { id: string; title: string; artist: string; album: string }
const keyword = ref('')
const activeTab = ref<'discover' | 'library' | 'history'>('discover')
const isPlaying = ref(false)
const currentTrack = ref<Track | null>(null)
const tracks = ref<Track[]>([])
const notice = ref('星海音源尚未连接')

const filteredTracks = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  if (!q) return tracks.value
  return tracks.value.filter(t => [t.title, t.artist, t.album].some(v => v.toLowerCase().includes(q)))
})

function search() {
  notice.value = keyword.value.trim()
    ? '搜索接口尚未接入：下一步将适配星海可用的搜索元数据接口。'
    : '请输入歌曲名或歌手名'
}
function play(track: Track) {
  currentTrack.value = track
  isPlaying.value = false
  notice.value = '播放解析尚未接通，当前不会调用其他音源。'
}
</script>

<template>
  <main class="app-shell">
    <header class="topbar">
      <div class="brand-mark"><Waves :size="20" /></div>
      <div class="brand-copy">
        <strong>洛雪 <span>· 星海</span></strong>
        <small>ONE SOURCE. PURE MUSIC.</small>
      </div>
      <div class="source-pill"><i></i> 星海专属</div>
    </header>

    <section class="hero">
      <p class="eyebrow">YOUR MUSIC SPACE</p>
      <h1>让音乐，<br /><em>自由流动。</em></h1>
      <p class="hero-sub">简洁、沉浸，只使用星海音源。</p>
      <div class="search-box">
        <Search :size="19" />
        <input v-model="keyword" placeholder="搜索歌曲、歌手或专辑" @keydown.enter="search" />
        <button @click="search">搜索</button>
      </div>
    </section>

    <section class="section-heading">
      <div>
        <p class="eyebrow">YOUR COLLECTION</p>
        <h2>{{ activeTab === 'discover' ? '音乐空间' : activeTab === 'library' ? '我的收藏' : '最近播放' }}</h2>
      </div>
      <span class="count">{{ filteredTracks.length }} 首</span>
    </section>

    <nav class="tabs" aria-label="音乐导航">
      <button :class="{ active: activeTab === 'discover' }" @click="activeTab = 'discover'"><Disc3 :size="16" />发现</button>
      <button :class="{ active: activeTab === 'library' }" @click="activeTab = 'library'"><Heart :size="16" />收藏</button>
      <button :class="{ active: activeTab === 'history' }" @click="activeTab = 'history'"><Clock3 :size="16" />最近</button>
    </nav>

    <section class="empty-state">
      <div class="empty-disc"><Radio :size="34" /></div>
      <h3>等待星海连接</h3>
      <p>{{ notice }}</p>
      <span class="status-line"><i></i> 播放源：星海 v3.2.23 · 未连接</span>
    </section>

    <section v-if="filteredTracks.length" class="track-list">
      <button v-for="track in filteredTracks" :key="track.id" class="track-row" @click="play(track)">
        <span class="track-art"><Disc3 :size="20" /></span>
        <span class="track-meta"><b>{{ track.title }}</b><small>{{ track.artist }} · {{ track.album }}</small></span>
        <Play :size="17" />
      </button>
    </section>

    <footer class="player-bar">
      <div class="now-playing">
        <div class="mini-art"><Disc3 :size="20" /></div>
        <div><b>{{ currentTrack?.title ?? '尚未播放' }}</b><small>{{ currentTrack?.artist ?? '连接星海后开始播放' }}</small></div>
      </div>
      <div class="player-controls">
        <button aria-label="上一首" disabled><SkipBack :size="19" /></button>
        <button class="play-button" aria-label="播放或暂停" :disabled="!currentTrack" @click="isPlaying = !isPlaying">
          <Pause v-if="isPlaying" :size="19" /><Play v-else :size="19" />
        </button>
        <button aria-label="下一首" disabled><SkipForward :size="19" /></button>
      </div>
      <div class="queue-icon"><ListMusic :size="20" /></div>
    </footer>
    <div class="safe-area"></div>
  </main>
</template>