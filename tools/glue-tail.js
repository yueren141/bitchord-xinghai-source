
// ============================================================
// [3/3] BitChord 导出胶水：searchTracks / getTrackStreamUrl
// ============================================================

var XH_TRACK_PREFIX = 'xh1.';
var XH_NETEASE_SEARCH_URL = 'https://music.163.com/api/search/get/web';
var XH_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/** 把曲目元数据打包成 BitChord 上游 trackId（base64url，不含 "::"） */
function xhEncodeTrack(meta) {
  return XH_TRACK_PREFIX + globalThis.__xh_b64EncodeUtf8(JSON.stringify(meta));
}

function xhDecodeTrack(trackId) {
  try {
    if (typeof trackId !== 'string' || trackId.indexOf(XH_TRACK_PREFIX) !== 0) return null;
    var json = globalThis.__xh_b64DecodeUtf8(trackId.substring(XH_TRACK_PREFIX.length));
    var meta = JSON.parse(json);
    if (!meta || !meta.id) return null;
    return meta;
  } catch (e) {
    console.log('[XingHai-BitChord] decode trackId failed: ' + e.message);
    return null;
  }
}

/** BitChord 音质档 → LX 音质枚举 */
function xhTierToLxQuality(tier) {
  switch (String(tier || '').toUpperCase()) {
    case 'LOSSLESS': return 'flac';
    case 'LOW': return '128k';
    default: return '320k';
  }
}

function xhArtistFromNetease(song) {
  try {
    return (song.artists || []).map(function (a) { return a && a.name || ''; })
      .filter(function (n) { return !!n; }).join('/');
  } catch (e) { return ''; }
}

/**
 * [REBITCHORD-PATCH] 批量补封面：网易云搜索结果不带 picUrl，
 * 用公开的 song/detail 批量接口（一次请求最多 ~50 首）补齐 albumCover。
 * 返回 {songId: picUrl}；失败返回空 map，绝不影响搜索主链路。
 */
async function xhFetchCovers(songIds) {
  var map = {};
  try {
    if (!songIds.length) return map;
    var c = songIds.slice(0, 50).map(function (id) { return '{"id":' + id + '}'; }).join(',');
    var url = 'https://music.163.com/api/v3/song/detail?c=[' + c + ']';
    var resp = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': XH_UA, 'Referer': 'https://music.163.com' },
    });
    if (resp.status !== 200) return map;
    var data = JSON.parse(await resp.text());
    var songs = (data && data.songs) || [];
    for (var i = 0; i < songs.length; i++) {
      var pic = songs[i] && songs[i].al && songs[i].al.picUrl;
      if (pic) map[String(songs[i].id)] = pic;
    }
  } catch (e) {
    console.log('[XingHai-BitChord] cover fetch skipped: ' + e.message);
  }
  return map;
}

/** [REBITCHORD-PATCH] 带 UA/Referer 的 GET JSON 公共辅助 */
async function xhFetchJson(url) {
  var resp = await fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': XH_UA, 'Referer': 'https://music.163.com' },
  });
  if (resp.status !== 200) throw new Error('netease HTTP ' + resp.status);
  return JSON.parse(await resp.text());
}

/**
 * [REBITCHORD-PATCH] 网易云歌曲对象 → BitChord track（电台路线复用，含封面补齐）。
 * seenSeedId 是要排除的种子歌曲 id；返回前按 limit 截断。
 */
async function xhMapRadioSongs(songs, seedId, limit) {
  var seen = {};
  if (seedId) seen[String(seedId)] = true;
  var tracks = [];
  var songIds = [];
  for (var i = 0; i < songs.length && tracks.length < limit; i++) {
    var s = songs[i];
    if (!s || !s.id || seen[String(s.id)] || s.noCopyrightRcmd) continue;
    seen[String(s.id)] = true;
    songIds.push(s.id);
    var singer = xhArtistFromNetease(s);
    var albumName = (s.album && s.album.name) || '';
    var durationSec = Math.round((s.duration || 0) / 1000);
    tracks.push({
      id: xhEncodeTrack({
        p: 'wy',
        id: String(s.id),
        name: s.name || '',
        singer: singer,
        album: albumName,
        interval: durationSec,
      }),
      title: s.name || '',
      artist: singer,
      album: albumName,
      albumId: s.album ? String(s.album.id || '') : null,
      albumCover: null,
      duration: durationSec,
      audioQuality: 'FLAC',
      format: 'flac',
      availableQualities: ['LOW', 'HIGH', 'LOSSLESS'],
    });
  }
  var coverMap = await xhFetchCovers(songIds);
  for (var k = 0; k < tracks.length; k++) {
    try {
      var meta = xhDecodeTrack(tracks[k].id);
      var sid = meta && meta.id;
      if (sid && coverMap[sid]) tracks[k].albumCover = coverMap[sid];
    } catch (e2) { /* 单条失败跳过 */ }
  }
  return tracks;
}

/**
 * [REBITCHORD-PATCH] 风格电台：用「歌名」搜网易云歌单（type=1000），
 * 从风格歌单里拉曲目组电台。歌单是人工按风格整理的合集，候选天然
 * 多歌手、风格贴近种子歌曲 —— 取代「按歌手名组电台」的清一色问题。
 * 链路：歌名搜歌单 → 取前几个曲目量达标的歌单各拉一页（该接口固定
 * 每页 10 首）→ 合并去重、排除种子与下架曲目 → 补封面。
 * 任一环节失败都只让候选变少；最终空列表由宿主回退歌手搜索兜底。
 */
async function xhRadioTracks(songId, title, limit) {
  var kw = String(title || '').trim();
  if (!kw) {
    var d0 = await xhFetchJson('https://music.163.com/api/v3/song/detail?c=[{"id":' + songId + '}]');
    kw = ((d0 && d0.songs && d0.songs[0] && d0.songs[0].name) || '').trim();
  }
  if (!kw) return [];
  var d1 = await xhFetchJson(XH_NETEASE_SEARCH_URL
    + '?s=' + encodeURIComponent(kw) + '&type=1000&limit=8&offset=0');
  var playlists = (d1 && d1.result && d1.result.playlists) || [];
  var songs = [];
  for (var i = 0; i < playlists.length && songs.length < limit * 2; i++) {
    var p = playlists[i];
    if (!p || !p.id || (p.trackCount || 0) < 10) continue;
    try {
      var pd = await xhFetchJson('https://music.163.com/api/playlist/detail?id=' + p.id);
      songs = songs.concat((pd && pd.result && pd.result.tracks) || []);
    } catch (e) { /* 单个歌单失败跳过 */ }
  }
  if (!songs.length) return [];
  return await xhMapRadioSongs(songs, songId, limit);
}

/** 网易云公开搜索（主链路，已实测可用） */
async function xhSearchNetease(query, limit) {
  var url = XH_NETEASE_SEARCH_URL
    + '?s=' + encodeURIComponent(query)
    + '&type=1&limit=' + limit + '&offset=0';
  var resp = await fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': XH_UA, 'Referer': 'https://music.163.com' },
  });
  if (resp.status !== 200) throw new Error('netease search HTTP ' + resp.status);
  var text = await resp.text();
  var data = JSON.parse(text);
  var songs = (data && data.result && data.result.songs) || [];
  var tracks = [];
  var songIds = [];
  for (var i = 0; i < songs.length && tracks.length < limit; i++) {
    var s = songs[i];
    if (!s || !s.id) continue;
    songIds.push(s.id);
    var singer = xhArtistFromNetease(s);
    var albumName = (s.album && s.album.name) || '';
    var durationSec = Math.round((s.duration || 0) / 1000);
    tracks.push({
      id: xhEncodeTrack({
        p: 'wy',
        id: String(s.id),
        name: s.name || '',
        singer: singer,
        album: albumName,
        interval: durationSec,
      }),
      title: s.name || '',
      artist: singer,
      album: albumName,
      albumId: s.album ? String(s.album.id || '') : null,
      albumCover: null, // [REBITCHORD-PATCH] 批量补齐，见下方 xhFetchCovers
      duration: durationSec,
      audioQuality: 'FLAC',
      format: 'flac',
      availableQualities: ['LOW', 'HIGH', 'LOSSLESS'],
    });
  }
  // [REBITCHORD-PATCH] 一次批量请求补齐封面
  var coverMap = await xhFetchCovers(songIds);
  for (var k = 0; k < tracks.length; k++) {
    try {
      var meta = xhDecodeTrack(tracks[k].id);
      var sid = meta && meta.id;
      if (sid && coverMap[sid]) tracks[k].albumCover = coverMap[sid];
    } catch (e2) { /* 单条失败跳过 */ }
  }
  return tracks;
}

/** GD Studio 聚合搜索（备用链路；接口不稳，失败不影响主链路） */
async function xhSearchGd(query, limit) {
  var url = 'https://music-api.gdstudio.xyz/api.php?types=search&source=netease'
    + '&name=' + encodeURIComponent(query) + '&count=' + limit + '&pages=1';
  var resp = await fetch(url, { method: 'GET', headers: { 'User-Agent': XH_UA } });
  if (resp.status !== 200) throw new Error('gd search HTTP ' + resp.status);
  var text = await resp.text();
  var arr = JSON.parse(text);
  if (!Array.isArray(arr)) throw new Error('gd search: unexpected body');
  var tracks = [];
  for (var i = 0; i < arr.length && tracks.length < limit; i++) {
    var g = arr[i];
    if (!g || (!g.id && g.id !== 0)) continue;
    var singer = Array.isArray(g.artist)
      ? g.artist.map(function (a) { return (a && a.name) || a || ''; }).filter(Boolean).join('/')
      : String(g.artist || '');
    var albumName = (g.album && typeof g.album === 'object') ? (g.album.name || '') : String(g.album || '');
    var durationSec = Math.round((g.duration || 0) / 1000) || 0;
    tracks.push({
      id: xhEncodeTrack({
        p: 'wy',
        id: String(g.id),
        name: g.name || '',
        singer: singer,
        album: albumName,
        interval: durationSec,
      }),
      title: g.name || '',
      artist: singer,
      album: albumName,
      albumId: null,
      albumCover: null,
      duration: durationSec,
      audioQuality: 'FLAC',
      format: 'flac',
      availableQualities: ['LOW', 'HIGH', 'LOSSLESS'],
    });
  }
  return tracks;
}

/**
 * BitChord: 搜索。
 * 参数由宿主以 JS 字面量注入：searchTracks("query", limit, {settings:{...}})
 */
module.exports.searchTracks = async function (query, limit, context) {
  var q = String(query || '').trim();
  var n = Math.max(1, Math.min(Number(limit) || 20, 50));
  if (!q) return { tracks: [], total: 0 };

  // [REBITCHORD-PATCH] 电台约定：宿主传 "radio:<网易云歌曲id>||<歌名>"
  // 时不做文本搜索，改为用歌名搜风格歌单组电台。歌名缺失时由电台
  // 链路自行查歌曲详情。该路线没有 GD 备用（歌单搜索仅网易云有）；
  // 空列表由宿主回退到歌手搜索兜底。
  if (q.indexOf('radio:') === 0) {
    var rest = q.substring('radio:'.length);
    var sep = rest.indexOf('||');
    var radioSongId = (sep >= 0 ? rest.substring(0, sep) : rest).trim();
    var radioTitle = sep >= 0 ? rest.substring(sep + 2).trim() : '';
    if (!/^\d+$/.test(radioSongId)) return { tracks: [], total: 0 };
    var radioTracks = await xhRadioTracks(radioSongId, radioTitle, n);
    return { tracks: radioTracks, total: radioTracks.length };
  }

  var tracks = [];
  var lastError = '';
  try {
    tracks = await xhSearchNetease(q, n);
  } catch (e) {
    lastError = 'netease: ' + e.message;
  }
  if (tracks.length === 0) {
    try {
      tracks = await xhSearchGd(q, n);
    } catch (e2) {
      lastError += (lastError ? ' | ' : '') + 'gd: ' + e2.message;
    }
  }
  if (tracks.length === 0 && lastError) {
    throw new Error('星海源搜索失败: ' + lastError);
  }
  return { tracks: tracks, total: tracks.length };
};

/**
 * [REBITCHORD-PATCH] 把已确认支持 HTTPS 的音乐 CDN 直链从 http 升级为 https。
 * 白名单：网易云（126.net）、酷狗（kugou.com/kglink.cn）、酷我（kuwo.cn）、
 * QQ（qq.com）。其余域名的 http 链接原样返回。
 */
function xhUpgradeToHttps(u) {
  try {
    var m = /^http:\/\/([^\/?#]+)/i.exec(u);
    if (!m) return u;
    var host = m[1].toLowerCase();
    var ok = /(^|\.)126\.net$|(^|\.)music\.126\.net$|(^|\.)kugou\.com$|(^|\.)kglink\.cn$|(^|\.)kuwo\.cn$|(^|\.)qq\.com$/.test(host);
    if (ok) return 'https://' + u.slice(7);
  } catch (e) { /* 原样返回 */ }
  return u;
}

/**
 * BitChord: 取播放直链。
 * 走星海原始脚本注册的 LX request 事件管道（与洛雪内行为一致）。
 */
module.exports.getTrackStreamUrl = async function (trackId, quality, context) {
  var meta = xhDecodeTrack(String(trackId || ''));
  if (!meta) throw new Error('无法识别的曲目 ID（需由本模块搜索产生）');

  var handler = globalThis.__xh_getRequestHandler();
  if (!handler) throw new Error('星海脚本未完成初始化（未注册 request 处理器）');

  // 档位：参数与 context.settings 双读（BitChord 两处都会传）
  var tier = String(
    quality
    || (context && context.settings && context.settings.quality && context.settings.quality.value)
    || 'HIGH'
  );
  var settings = (context && context.settings) || {};
  var strict = !!(settings.fallbackMode && settings.fallbackMode.value === 'strict');
  var lxQuality = xhTierToLxQuality(tier);

  var musicInfo = {
    songmid: meta.id,
    name: meta.name || '',
    singer: meta.singer || '',
    albumName: meta.album || '',
    interval: meta.interval || '',
  };

  var url = await handler({ source: meta.p, action: 'musicUrl', info: { type: lxQuality, musicInfo: musicInfo } });

  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('星海源未返回有效播放链接');
  }
  // [REBITCHORD-PATCH] Android prod 构建禁明文 HTTP（usesCleartextTraffic=false），
  // 而星海后端返回的网易云直链是 http:// —— ExoPlayer 会直接拒绝加载，表现就是
  // 卡 0:00 不出声。这些 CDN 域名均支持 HTTPS（同一签名 URL 实测 200），升级协议
  // 即可。只升级已知支持 HTTPS 的域名，避免误伤不支持 https 的冷门源。
  url = xhUpgradeToHttps(url);
  // strict 模式：要求无损却拿到了 mp3 —— 拒绝，让 BitChord 去试别的源
  if (strict && String(tier).toUpperCase() === 'LOSSLESS' && /\.mp3(\?|$)/i.test(url)) {
    throw new Error('strict 模式：上游无可用无损');
  }

  var audioQuality;
  var bitrate = null;
  if (String(tier).toUpperCase() === 'LOSSLESS') { audioQuality = 'FLAC'; }
  else if (String(tier).toUpperCase() === 'LOW') { audioQuality = '128kbps'; bitrate = 128; }
  else { audioQuality = '320kbps'; bitrate = 320; }

  return {
    streamUrl: url,
    track: {
      id: String(trackId),
      audioQuality: audioQuality,
      mimeType: null,
      bitDepth: null,
      sampleRate: null,
      bitrate: bitrate,
      audioModes: null,
    },
  };
};

console.log('[XingHai-BitChord] module exports ready: searchTracks, getTrackStreamUrl');
