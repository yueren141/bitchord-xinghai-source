#!/usr/bin/env node
/**
 * 星海源自动转换构建器（CI 与本地共用）
 *
 * 用法:
 *   node tools/build.js --version 3.2.24 [--url <上游 js 地址>] [--force]
 *
 * 行为:
 *   1. 下载上游 LX 脚本（默认按版本号拼 yy.kxwa.top 地址）
 *   2. 注释掉 probeDomains / fetchIp / checkUpdate 三处启动调用
 *      （BitChord 模块引擎按需重建，这些启动噪音每次加载都空跑一轮请求）
 *   3. 前接 LX 桥接垫片（shim-head.js）、后接 BitChord 导出胶水（glue-tail.js）
 *   4. 递增 index.json 版本（上游变了→后缀重置为 .1；同版本 --force 重建→后缀+1），
 *      code 恒 +1 触发 BitChord 重拉
 *
 * 退出码: 0=已更新  1=失败  2=上游无新版本（无需更新）
 */
const fs = require('fs');
const path = require('path');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--force') args.force = true;
  else args[a] = process.argv[++i];
}

const ROOT = path.join(__dirname, '..');
const HEAD_PATH = path.join(__dirname, 'shim-head.js');
const TAIL_PATH = path.join(__dirname, 'glue-tail.js');
const IDX_PATH = path.join(ROOT, 'index.json');
const OUT_PATH = path.join(ROOT, 'xinghai-bitchord.js');

(async () => {
  const newVer = args['--version'];
  if (!newVer || !/^\d+\.\d+\.\d+$/.test(newVer)) {
    console.error('需要 --version x.y.z（x.y.z 为上游版本号）');
    process.exit(1);
  }
  const url = args['--url'] || `https://yy.kxwa.top/lx/xinghai-music-sourcev${newVer}.js`;

  const index = JSON.parse(fs.readFileSync(IDX_PATH, 'utf8'));
  const entry = index['category:music'][0];
  const curVersion = entry.version; // e.g. v3.2.23.2
  const curParts = curVersion.replace(/^v/, '').split('.');
  const curBase = curParts.slice(0, 3).join('.');
  const curSuffix = parseInt(curParts[3] || '0', 10);

  if (curBase === newVer && !args.force) {
    console.log(`上游仍为 v${newVer}，当前模块 ${curVersion}，无需更新`);
    process.exit(2);
  }

  console.log('fetching', url);
  const resp = await fetch(url, { headers: { 'User-Agent': 'rebitchord-source-bot' } });
  if (!resp.ok) {
    console.error('下载上游脚本失败 HTTP', resp.status);
    process.exit(1);
  }
  const upstream = await resp.text();
  if (!/@version/.test(upstream.slice(0, 800))) {
    console.error('下载内容不像星海源脚本（头部缺少 @version），中止');
    process.exit(1);
  }
  console.log('downloaded', upstream.length, 'bytes');

  // 注释掉启动调用；定义本身（async function xxx()）不受影响。
  // 第一处调用前插入说明注释块（与手工转换版保持一致，保证重复构建幂等）
  let patched = 0;
  const PATCH_NOTE = [
    '    // [BITCHORD-PATCH] BitChord 模块引擎按需重建（每个引擎独立 VM），',
    '    // 域名探测 / IP 上报 / 更新检查在每次加载时都会空跑一轮请求，',
    '    // 纯属噪音，全部裁掉；只保留令牌预取。',
  ];
  const lines = upstream.split('\n');
  const out = [];
  for (const line of lines) {
    const m = line.match(/^([ \t]*)(?:\/\/[ \t]*)?((?:await[ \t]+)?(probeDomains|fetchIp|checkUpdate)\(\);)[ \t]*$/);
    if (m) {
      if (patched === 0) out.push(...PATCH_NOTE);
      out.push(`${m[1]}// ${m[2]}`);
      patched++;
    } else {
      out.push(line);
    }
  }
  const patchedCode = out.join('\n');
  console.log('patched startup calls:', patched);
  if (patched === 0) {
    console.error('警告：未匹配到任何启动调用（上游结构可能已变化），中止以免带病发布');
    process.exit(1);
  }

  // 垫片头注释里的版本号同步更新（纯展示）
  const head = fs.readFileSync(HEAD_PATH, 'utf8')
    .replace(/xinghai-music-sourcev[\d.]+\.js/g, `xinghai-music-sourcev${newVer}.js`)
    .replace(/「星海音乐源 v[\d.]+」/g, `「星海音乐源 v${newVer}」`);
  const tail = fs.readFileSync(TAIL_PATH, 'utf8');

  fs.writeFileSync(OUT_PATH, `${head}${patchedCode}${tail}`);

  const nextSuffix = curBase === newVer ? curSuffix + 1 : 1;
  const nextVersion = `v${newVer}.${nextSuffix}`;
  entry.version = nextVersion;
  entry.code = (entry.code || 0) + 1;
  entry.description =
    `由洛雪自定义音源「星海音乐源 v${newVer}」自动转换的 BitChord 模块。` +
    '搜索走网易云公开接口，取流走星海后端（网易云 128k/320k/FLAC），' +
    '直链自动升级 https 并补专辑封面。仅供学习交流，请支持正版。';
  entry.lastUpdated = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(IDX_PATH, JSON.stringify(index, null, 2) + '\n');

  console.log(`built ${OUT_PATH} | index: ${curVersion} -> ${nextVersion} | code: ${entry.code}`);
})().catch((e) => { console.error('FAIL:', (e && e.stack) || e); process.exit(1); });
