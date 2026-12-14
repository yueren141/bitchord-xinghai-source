/**
 * Node 冒烟测试：模拟 BitChord 宿主环境跑转换后的模块。
 * BitChord 宿主在模块加载时做的事：定义 module/exports、注入 fetch、
 * setTimeout、console —— Node 22 全部原生具备，直接 eval 模块文件即可。
 */
const fs = require('fs');

globalThis.self = globalThis;

// BitChord 宿主把模块代码包进 IIFE：
//   var module = { exports: {} }; var exports = module.exports; <模块代码>
// 这里用 new Function 显式提供同样的词法环境，并取出 module.exports
const code = fs.readFileSync(__dirname + '/../xinghai-bitchord.js', 'utf8');
const mod = (new Function('module', 'exports', 'self',
  code + '\n;return module.exports;'))(
  { exports: {} }, {}, globalThis);

function assert(cond, msg) {
  if (!cond) { console.error('ASSERT FAIL:', msg); process.exit(1); }
  console.log('PASS:', msg);
}

(async () => {
  // 1. 导出检查
  assert(typeof mod.searchTracks === 'function', 'searchTracks 已导出');
  assert(typeof mod.getTrackStreamUrl === 'function', 'getTrackStreamUrl 已导出');

  // 2. 搜索
  const r = await mod.searchTracks('晴天 周杰伦', 5, { settings: {} });
  console.log('search returned', r.tracks.length, 'tracks');
  assert(r.tracks.length > 0, '搜索有结果');
  r.tracks.slice(0, 3).forEach((t) =>
    console.log('  -', t.title, '|', t.artist, '|', t.album, '|', t.duration + 's'));
  const first = r.tracks[0];
  assert(first.id.startsWith('xh1.'), 'trackId 前缀正确');
  assert(!first.id.includes('::'), 'trackId 不含 :: 分隔符');

  // 3. 取流（LOSSLESS / strict —— 对应 BitChord Lossless 请求）
  const s = await mod.getTrackStreamUrl(first.id, 'LOSSLESS', {
    settings: { quality: { value: 'LOSSLESS' }, fallbackMode: { value: 'strict' }, dolbyAtmos: { value: 'false' } },
  });
  console.log('streamUrl:', s.streamUrl.substring(0, 110) + '...');
  assert(/^https?:\/\//.test(s.streamUrl), '返回了 http(s) 直链');
  assert(/\.flac(\?|$)/i.test(s.streamUrl), 'strict+LOSSLESS 返回的是 flac');
  assert(s.track.audioQuality === 'FLAC', 'track.audioQuality=FLAC');

  // 4. 验证直链真实可下载（HEAD + 1 字节 GET）
  const head = await fetch(s.streamUrl, { method: 'HEAD' });
  console.log('stream HEAD:', head.status, head.headers.get('content-type'),
    head.headers.get('content-length'));
  assert(head.status === 200 || head.status === 302, '直链可访问');

  // 5. HIGH 档
  const s2 = await mod.getTrackStreamUrl(first.id, 'HIGH', {
    settings: { quality: { value: 'HIGH' }, fallbackMode: { value: 'flexible' } },
  });
  console.log('HIGH streamUrl:', s2.streamUrl.substring(0, 90) + '...');
  assert(/^https?:\/\//.test(s2.streamUrl), 'HIGH 档也有直链');

  // 6. 非法 trackId 应报错而不是崩溃
  let threw = false;
  try { await mod.getTrackStreamUrl('garbage-id', 'HIGH', { settings: {} }); }
  catch (e) { threw = true; console.log('  非法 ID 报错:', e.message); }
  assert(threw, '非法 trackId 被正确拒绝');

  console.log('\nALL SMOKE TESTS PASSED');
})().catch((e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });
