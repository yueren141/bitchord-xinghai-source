/**
 * 星海音乐源 → BitChord 模块转换版
 * =====================================================================
 * 原始来源 : LX Music 自定义音源「星海音乐源 v3.2.23」
 *            https://yy.kxwa.top/lx/xinghai-music-sourcev3.2.23.js
 *            作者: 万去了了 / 科学大魔王
 * 转换说明 : 本文件把 LX 的 globalThis.lx 事件桥适配到 BitChord
 *            (kushagrasinghx/BitChord) 的 QuickJS 模块协议上：
 *            - 头部: lx 桥接垫片（用宿主注入的 fetch() 实现 lx.request）
 *            - 中部: 星海源原始脚本（除两处带 [BITCHORD-PATCH] 标记的
 *                    启动项裁剪外逐字保留）
 *            - 尾部: BitChord 导出胶水（searchTracks / getTrackStreamUrl）
 * 搜索来源 : 网易云公开搜索接口（GD 接口作备用，宕机时自动跳过）
 * 免责声明 : 仅供学习交流，请支持正版。脚本由用户自行提供与维护。
 * =====================================================================
 */

// ============================================================
// [1/3] LX 桥接垫片：在 BitChord 的 QuickJS 沙箱里伪造 globalThis.lx
// 依赖宿主已有能力：fetch()、setTimeout()、console、Promise、Math、Date
// ============================================================
;(function () {
  'use strict';

  // ---- 纯 JS 的 URL-Safe Base64（UTF-8 安全）----
  // BitChord 沙箱没有 btoa/Buffer，trackId 编码全部用它
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function b64EncodeUtf8(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xD800 && c < 0xDC00 && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
      }
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) bytes.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else bytes.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    var out = '';
    for (var j = 0; j < bytes.length; j += 3) {
      var b0 = bytes[j], b1 = bytes[j + 1], b2 = bytes[j + 2];
      out += B64_CHARS[b0 >> 2];
      out += B64_CHARS[((b0 & 3) << 4) | ((b1 || 0) >> 4)];
      out += (b1 === undefined) ? '' : B64_CHARS[((b1 & 15) << 2) | ((b2 || 0) >> 6)];
      out += (b2 === undefined) ? '' : B64_CHARS[b2 & 63];
    }
    return out;
  }

  function b64DecodeUtf8(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    var bytes = [], buffer = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = chars.indexOf(s.charAt(i));
      if (v < 0 || v > 63) continue;
      buffer = (buffer << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 0xFF); }
    }
    var out = '';
    for (var j = 0; j < bytes.length;) {
      var b = bytes[j];
      if (b < 0x80) { out += String.fromCharCode(b); j += 1; }
      else if (b < 0xE0) { out += String.fromCharCode(((b & 0x1F) << 6) | (bytes[j + 1] & 0x3F)); j += 2; }
      else if (b < 0xF0) {
        out += String.fromCharCode(((b & 0x0F) << 12) | ((bytes[j + 1] & 0x3F) << 6) | (bytes[j + 2] & 0x3F));
        j += 3;
      } else {
        var cp = ((b & 0x07) << 18) | ((bytes[j + 1] & 0x3F) << 12) | ((bytes[j + 2] & 0x3F) << 6) | (bytes[j + 3] & 0x3F);
        var c = cp - 0x10000;
        out += String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF));
        j += 4;
      }
    }
    return out;
  }

  // 供尾部胶水复用
  globalThis.__xh_b64EncodeUtf8 = b64EncodeUtf8;
  globalThis.__xh_b64DecodeUtf8 = b64DecodeUtf8;

  // ---- LX 事件桥 ----
  var __xh_requestHandler = null;
  var __xh_inited = null;

  globalThis.lx = {
    version: '2.0.0',
    env: { platform: 'android', version: '1.0.0' },
    EVENT_NAMES: { request: 'request', inited: 'inited', updateAlert: 'updateAlert' },

    // LX 的 send(): 脚本 → 宿主。BitChord 无对应 UI，落到日志。
    send: function (eventName, data) {
      try {
        if (eventName === 'inited') {
          __xh_inited = data || null;
          var keys = data && data.sources ? Object.keys(data.sources) : [];
          console.log('[XingHai-BitChord] inited, sources: ' + keys.join(','));
        } else if (eventName === 'updateAlert') {
          console.log('[XingHai-BitChord] updateAlert: ' + ((data && data.log) || ''));
        }
      } catch (e) {}
      return Promise.resolve();
    },

    // LX 的 on(): 只处理 request 事件（音乐源核心入口）
    on: function (eventName, handler) {
      if (eventName === 'request' && typeof handler === 'function') {
        __xh_requestHandler = handler;
      }
      return Promise.resolve();
    },

    // LX 的 request(url, options, callback): 用宿主 fetch() 实现
    // callback(err, resp)，resp: { statusCode, headers, body }
    // 返回取消函数（BitChord 沙箱无真取消，做静默失效）
    request: function (url, options, callback) {
      var opts = options || {};
      var cb = typeof callback === 'function' ? callback : function () {};
      var cancelled = false;
      (async function () {
        try {
          var fetchOptions = {
            method: opts.method || 'GET',
            headers: Object.assign({}, opts.headers || {}),
          };
          if (opts.body !== undefined && opts.body !== null) {
            fetchOptions.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
          }

          var respPromise = fetch(url, fetchOptions);
          var timeoutMs = Number(opts.timeout);
          if (timeoutMs > 0) {
            var fired = false;
            var timerPromise = new Promise(function (resolve) {
              setTimeout(function () { fired = true; resolve(); }, timeoutMs);
            });
            // clearTimeout 在 BitChord 里是空操作，竞速结束后晚到的 resolve 无副作用
            respPromise = Promise.race([
              respPromise,
              timerPromise.then(function () {
                if (fired) throw new Error('request timeout (' + timeoutMs + 'ms): ' + url);
                throw new Error('request cancelled');
              }),
            ]);
          }

          var resp = await respPromise;
          if (cancelled) return;
          var text = '';
          try { text = await resp.text(); } catch (e2) { text = ''; }
          cb(null, { statusCode: resp.status, headers: {}, body: text });
        } catch (e) {
          if (cancelled) return;
          cb(e instanceof Error ? e : new Error((e && e.message) || String(e)), null);
        }
      })();
      return function () { cancelled = true; };
    },

    // LX 的 utils（本脚本仅在容错分支用到 buffer，给最小实现）
    utils: {
      crypto: {},
      buffer: {
        from: function (str, enc) { return { __xhBuf: true, data: String(str), encoding: enc || 'utf-8' }; },
        bufToString: function (buf, enc) {
          if (!buf) return '';
          if (enc === 'base64' && buf.encoding === 'utf-8') return b64EncodeUtf8(String(buf.data));
          return String(buf.data);
        },
      },
    },

    currentScriptInfo: {
      name: '星海音乐源 (BitChord 转换版)',
      description: 'Converted from LX custom source',
      version: 'v3.2.23',
      author: '万去了了 / 科学大魔王',
      homepage: 'https://yy.kxwa.top/',
      rawScript: '',
    },
  };

  // 供尾部胶水直接走 LX 原始 request 事件管道
  globalThis.__xh_getRequestHandler = function () { return __xh_requestHandler; };
  globalThis.__xh_getInited = function () { return __xh_inited; };
})();
/*!
 * @name         星海音乐源
 * @description  GDAPI | 聚合 | ChKSz API | 全平台支持 24bit FLAC；QQ 音源部分时段不可用（会尽量维持）｜建议与反馈：https://yy.kxwa.top/survey.php?k=192ee708d4721bc9077f8f1738296c1b
 * @version      v3.2.23
 * @author       万去了了 / 科学大魔王
 * @homepage     https://zddyr.top/
 * @see          http://gc.kxwa.top/
 * @lastUpdate   2026-12-07
 * @update       旧域名已被注册局封禁（原因不详，暂未收到邮件通知），必须更新到本版才能继续使用；如仍失败请加 QQ 群 1137764231
 * @qqgroup      1137764231（星海音乐 & 科网技术交流群）
 * @license      仅供学习交流，请支持正版
 */

const { EVENT_NAMES, request, on, send, env } = globalThis.lx;

// ==================== 用户配置区域 ====================
const KW_DECRYPT_PROXY = {
    url: '',
    allowEncryptedLossless: false,
    urlParamName: 'url',
    ekeyParamName: 'ekey',
};

const CHKSZ_CONFIG = {
    apikey: '',
    enableNetease: true,
    enableQQ: true,
};

// 卡密：预留（暂不启用）
const LICENSE_CONFIG = {
    code: '',
};
// ====================================================

const URL_CONFIG = {
    domains: {
        primary: 'yy.kxwa.top',         // 主 API（旧域名被注册局封禁，统一走这个）
        middle:  'yy.kxwa.top',         // 兼容字段：与主域名一致（不再使用旧域名）
        backup:  'yy.kxwa.top',         // 备用：与主一致
        gdStudio: 'music-api.gdstudio.xyz',
        chkszNew: 'api.chksz.com'
    },
    paths: {
        backend: '/lx/api/',
        version: '/lx/versionh2.php',
        update: '/lx/vers.php',
        ip: '/ip.php',
        gdApi: '/api.php',
        chkszNetease: '/api/163_music',
        chkszQQ: '/api/qq_music'
    },
    gdParams: 'use_xbridge3=true&loader_name=forest&need_sec_link=1&sec_link_scene=im&theme=light'
};

const buildUrl = (domainKey, pathKey, extraQuery = '') => {
    const domain = URL_CONFIG.domains[domainKey];
    const path = URL_CONFIG.paths[pathKey];
    if (!domain || !path) throw new Error(`URL配置错误: ${domainKey} / ${pathKey}`);
    let url = `https://${domain}${path}`;
    if (extraQuery) {
        if (extraQuery.startsWith('&') && !path.includes('?')) {
            url += '?' + extraQuery.substring(1);
        } else {
            url += extraQuery;
        }
    }
    return url;
};

// 主域名在部分地区会被 DNS 污染/拦截：网络失败或 5xx 时自动切到备用域名重试一次。
// 只作用于主 API 域名的请求，第三方接口（GD / ChkSz）不受影响。
// 自有 API 域名：统一走 yy.kxwa.top（旧域名已被注册局封禁，回退列表自动去重）
// 触发条件：网络错误 / 无响应 / 5xx；第三方接口（GD / ChkSz）不参与。
const API_HOSTS = Array.from(new Set([
    URL_CONFIG.domains.primary,
    URL_CONFIG.domains.middle,
    URL_CONFIG.domains.backup,
]));

/** 按 URL 当前所在级别，生成「本级 + 后面所有兜底级别」的尝试序列 */
const fallbackChain = (url) => {
    const idx = API_HOSTS.findIndex((h) => h && url.includes(h));
    if (idx < 0) return [url];
    const host = API_HOSTS[idx];
    return API_HOSTS.slice(idx).map((h) => url.replace(host, h));
};

const requestWithFallback = (url, options, callback) => {
    const chain = [...new Set(fallbackChain(url))].filter(Boolean);
    if (chain.length <= 1) return request(url, options, callback);
    const tryAt = (i) => {
        request(chain[i], options, (err, resp) => {
            const failed = !!err || !resp ||
                (typeof resp.statusCode === 'number' && resp.statusCode >= 500);
            if (!failed || i + 1 >= chain.length) return callback(err, resp);
            tryAt(i + 1);
        });
    };
    tryAt(0);
};

const SCRIPT_VERSION = 'v3.2.23';
const SCRIPT_NAME = 'XingHaiMusicSource';
const SOURCE_MAP = { tx: 'qq', mg: 'migu', kw: 'kw', kg: 'kg', qs: 'qs' };
const PLATFORM_NAMES = { wy: '网易云音乐', tx: 'QQ音乐', kw: '酷我音乐', kg: '酷狗音乐', mg: '咪咕音乐', qs: '汽水音乐' };
const MUSIC_QUALITIES = {
    wy: ['128k','320k','flac','hires','atmos','master'],
    tx: ['128k','192k','320k','flac','hires','atmos','atmos_plus','master'],
    // 上游没有真母带：master / hires 与 flac 拿到的是同一个文件（16bit/44.1kHz），
    // 有全景声资源的曲子还会给 4 声道有损 Ogg，兼容性反而更差。最高只留无损。
    kw: ['128k','320k','flac'],
    kg: ['128k','320k','flac','hires','atmos','master'],
    mg: ['128k','320k','flac'],
    qs: ['128k','320k','flac','spatial','hires']
};

const CHKSZ_NETEASE_LEVEL_MAP = {
    '128k': 'standard', '320k': 'exhigh', 'flac': 'lossless',
    'hires': 'hires', 'atmos': 'jymaster', 'master': 'jymaster'
};

const CHKSZ_QQ_SIZE_MAP = {
    '128k': '128k', '192k': '320k', '320k': '320k',
    'flac': 'flac', 'hires': 'hires',
    'atmos': 'master', 'atmos_plus': 'master', 'master': 'master'
};

const GD_BR_MAP = { '128k':'128', '320k':'320', 'flac':'740', 'hires':'999' };
const GD_SUPPORTED_QUALITIES = new Set(['128k','320k','flac','hires']);

const TOKEN_TTL = 4 * 60 * 1000;   // 服务端有效期 5 分钟，本地提前 1 分钟换新，避开边界过期

let userIp = null;
let userToken = '';
let tokenTimestamp = 0;
let clientHeader = '';
let deviceId = '';
let availablePlatforms = [];
const extraCache = new Map();

// -------------------- 工具函数 --------------------
function isBuffer(obj) {
    return obj && typeof obj === 'object' &&
        ((typeof Buffer !== 'undefined' && Buffer.isBuffer(obj)) ||
        (typeof obj.constructor === 'function' && obj.constructor.name === 'Buffer'));
}

function safeParseBody(body) {
    if (typeof body === 'string') {
        const trimmed = body.trim();
        if (/^[{["]/.test(trimmed)) { try { return JSON.parse(trimmed); } catch (e) {} }
        return body;
    }
    if (typeof body === 'object' && body !== null) {
        try { if (typeof body.toString === 'function' && body.toString() !== '[object Object]') body = body.toString('utf-8'); } catch (e) {}
        if (typeof body === 'object' && !isBuffer(body)) return body;
    }
    try {
        if (isBuffer(body)) {
            if (globalThis.lx?.utils?.buffer?.bufToString) body = globalThis.lx.utils.buffer.bufToString(body, 'utf-8');
            else if (typeof Buffer !== 'undefined') body = Buffer.from(body).toString('utf-8');
            else body = String(body);
        }
    } catch (e) {}
    if (typeof body === 'string') {
        const trimmed = body.trim();
        if (/^[{["]/.test(trimmed)) { try { return JSON.parse(trimmed); } catch (e) {} }
    }
    return body;
}

function safeBase64Encode(str) {
    try {
        if (globalThis.lx?.utils?.buffer?.from) {
            const buf = globalThis.lx.utils.buffer.from(str, 'utf-8');
            return globalThis.lx.utils.buffer.bufToString(buf, 'base64');
        }
        if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf-8').toString('base64');
        return btoa(unescape(encodeURIComponent(str)));
    } catch (e) {
        return str;
    }
}

function simpleGetQueryParam(url, key) {
    if (typeof url !== 'string' || !url) return null;
    const qIdx = url.indexOf('?');
    if (qIdx < 0) return null;
    let query = url.substring(qIdx + 1);
    const hashIdx = query.indexOf('#');
    if (hashIdx >= 0) query = query.substring(0, hashIdx);
    const pairs = query.split('&');
    for (const p of pairs) {
        const eq = p.indexOf('=');
        if (eq < 0) continue;
        if (p.substring(0, eq) === key) {
            try { return decodeURIComponent(p.substring(eq + 1)); } catch (e) { return p.substring(eq + 1); }
        }
    }
    return null;
}

function generateDeviceId() {
    return 'lx-online-' + Math.random().toString(36).substring(2, 8) + Date.now().toString(36).slice(-4);
}

function buildClientHeader() {
    let deviceType = 'unknown';
    try {
        const p = (env?.platform || '').toLowerCase();
        if (p.includes('android')) deviceType = 'Android';
        else if (p.includes('ios')) deviceType = 'iOS';
        else if (p.includes('win')) deviceType = 'Windows';
        else if (p.includes('mac')) deviceType = 'macOS';
        else if (p.includes('linux')) deviceType = 'Linux';
    } catch (e) {}
    return `${SCRIPT_NAME}/${SCRIPT_VERSION} (${deviceType})`;
}

// 令牌只能由服务器签发（/lx/api/token.php）。
// 以前是本地拼一段 base64 就当令牌，服务端从 2026-11 起不再承认这种自签令牌，
// 必须拿服务器用私有密钥签出的 xh3. 令牌，否则一律 403。
let tokenPromise = null;

function fetchServerToken() {
    if (!deviceId) deviceId = generateDeviceId();
    const url = `${buildUrl('primary', 'backend')}token.php?device_id=${encodeURIComponent(deviceId)}`;
    return new Promise((resolve) => {
        requestWithFallback(url, {
            method: 'GET',
            timeout: 6000,
            headers: { 'User-Agent': 'lx-music', 'X-Client': clientHeader || 'LX-Music-Mobile' }
        }, (err, resp) => {
            if (err) return resolve('');
            try {
                const b = safeParseBody(resp.body);
                const tk = b && b.data && b.data.token;
                resolve(typeof tk === 'string' ? tk : '');
            } catch (e) { resolve(''); }
        });
    });
}

async function ensureTokenFresh(force = false) {
    if (!force && userToken && (Date.now() - tokenTimestamp) <= TOKEN_TTL) return;
    if (!tokenPromise) tokenPromise = fetchServerToken();
    let tk = '';
    try { tk = await tokenPromise; } catch (e) { tk = ''; }
    tokenPromise = null;
    if (tk) {
        userToken = tk;
        tokenTimestamp = Date.now();
    }
}

// 服务端判定令牌不可用（过期 / 换网导致 IP 不符 / 非服务器签发）时刷新一次重试
function needRefreshToken(resp) {
    const a = resp && resp.body && resp.body.auth;
    if (!a) return false;
    if (a.tk_mismatch === true) return true;
    if (a.device_id === 'untrusted-token' || a.tk_error) return true;
    return false;
}

// 所有请求都必须带服务器签发的令牌。
// 拿不到令牌就不发请求 —— 没有令牌的请求服务端一律按未授权处理，
// 与其发出去被拒，不如把原因直接抛给上层。
const httpFetch = async (url, options = {}, retried = false) => {
    await ensureTokenFresh();
    if (!userToken) throw new Error('获取服务器令牌失败，请检查网络后重试');
    const headers = { ...(options.headers || {}) };
    headers['X-Token'] = userToken;
    if (clientHeader) headers['X-Client'] = clientHeader;
    const code = (LICENSE_CONFIG.code || '').trim();
    if (code) headers['X-License'] = code;
    if (!headers['User-Agent']) headers['User-Agent'] = 'lx-music';
    const out = await new Promise((resolve, reject) => {
        requestWithFallback(url, { ...options, headers }, (err, resp) => {
            if (err) return reject(err);
            resolve({ body: safeParseBody(resp.body), statusCode: resp.statusCode, headers: resp.headers || {} });
        });
    });
    if (!retried && needRefreshToken(out)) {
        userToken = '';
        tokenTimestamp = 0;
        tokenPromise = null;
        await ensureTokenFresh(true);
        return httpFetch(url, options, true);
    }
    return out;
};

function mapQuality(target, avail) {
    const pm = {
        '臻品母带': 'jymaster', '臻品音质2.0': 'sky', '臻品音质AI': 'jyeffect',
        '臻品音质': 'jyeffect', 'Hires 无损24-Bit': 'hires', 'Hi-Res': 'hires',
        'FLAC': 'flac', '320k': '320k', '192k': '192k', '128k': '128k',
        '空间音频': 'spatial', 'Spatial': 'spatial'
    };
    if (avail.includes(target)) return target;
    const m = pm[target]; if (m && avail.includes(m)) return m;
    const order = ['jymaster', 'sky', 'jyeffect', 'hires', 'flac24bit', 'spatial', 'master', 'flac', '320k', '192k', '128k'];
    for (const q of order) if (avail.includes(q)) return q;
    return avail[0] || '128k';
}

// -------------------- 酷我加密链接处理 --------------------
function processKwEncryptedUrl(data, source) {
    if (source !== 'kw' || !KW_DECRYPT_PROXY.allowEncryptedLossless) {
        return data?.url || '';
    }
    let ekey = null;
    if (data?.ekey) {
        ekey = typeof data.ekey === 'string' ? data.ekey.trim() : String(data.ekey).trim();
    }
    if (!ekey && data?.url && typeof data.url === 'string') {
        ekey = simpleGetQueryParam(data.url, 'ekey');
    }
    if (!ekey || !KW_DECRYPT_PROXY.url) {
        return data?.url || '';
    }
    const rawUrl = typeof data.url === 'string' ? data.url : String(data.url);
    try {
        return `${KW_DECRYPT_PROXY.url}?${KW_DECRYPT_PROXY.urlParamName}=${encodeURIComponent(rawUrl)}&${KW_DECRYPT_PROXY.ekeyParamName}=${encodeURIComponent(ekey)}`;
    } catch (e) {
        return rawUrl;
    }
}

// -------------------- 网络接口 --------------------
async function fetchIp() {
    try {
        const r = await httpFetch(buildUrl('primary', 'ip'), { timeout: 3000 });
        if (r.body?.ip) {
            userIp = r.body.ip;
        }
    } catch (e) {}
}

async function getWyChkszUrl(id, quality) {
    const level = CHKSZ_NETEASE_LEVEL_MAP[quality];
    if (!level) throw new Error('chksz不支持该品质');
    const url = `https://${URL_CONFIG.domains.chkszNew}${URL_CONFIG.paths.chkszNetease}?id=${id}&level=${level}&apikey=${encodeURIComponent(CHKSZ_CONFIG.apikey)}`;
    const resp = await httpFetch(url, { headers: { 'User-Agent': 'LX-Music-Mobile' }, timeout: 8000 });
    if (resp.statusCode !== 200 || resp.body.code !== 200 || !resp.body.data?.url) {
        throw new Error(`chksz网易失败(${resp.statusCode}): ${resp.body?.msg || '未返回url'}`);
    }
    return { url: resp.body.data.url, lyric: null, cover: resp.body.data.picUrl || null };
}

async function getTxChkszUrl(musicInfo, quality) {
    const size = CHKSZ_QQ_SIZE_MAP[quality];
    if (!size) throw new Error('chksz不支持该品质');
    const mid = musicInfo.songmid || musicInfo.id;
    if (!mid) throw new Error('缺少QQ mid');
    const url = `https://${URL_CONFIG.domains.chkszNew}${URL_CONFIG.paths.chkszQQ}?mid=${mid}&size=${size}&type=json&apikey=${encodeURIComponent(CHKSZ_CONFIG.apikey)}`;
    const resp = await httpFetch(url, { headers: { 'User-Agent': 'LX-Music-Mobile' }, timeout: 8000 });
    if (resp.statusCode !== 200 || resp.body.code !== 200 || !resp.body.url) {
        throw new Error(`chksz QQ失败(${resp.statusCode}): ${resp.body?.msg || '未返回url'}`);
    }
    return { url: resp.body.url, lyric: resp.body.lrc || null, cover: resp.body.cover || null };
}

async function getWyGDUrl(id, q) {
    const br = GD_BR_MAP[q] || '320';
    const url = buildUrl('gdStudio', 'gdApi', `&${URL_CONFIG.gdParams}&types=url&source=netease&id=${id}&br=${br}`);
    let resp = await httpFetch(url, { headers: { 'User-Agent': 'LX-Music-Mobile' }, timeout: 8000 });
    if (q === 'hires' && (resp.statusCode !== 200 || !resp.body.url)) {
        const fallbackUrl = buildUrl('gdStudio', 'gdApi', `&${URL_CONFIG.gdParams}&types=url&source=netease&id=${id}&br=740`);
        resp = await httpFetch(fallbackUrl, { headers: { 'User-Agent': 'LX-Music-Mobile' }, timeout: 8000 });
    }
    if (resp.statusCode !== 200 || !resp.body.url) {
        throw new Error(`GD接口状态${resp.statusCode}，未返回音频`);
    }
    return { url: resp.body.url, lyric: null, cover: null };
}

// 自建后端接口（通用）
async function getUrlFromBackend(source, musicInfo, quality) {
    const backendSource = SOURCE_MAP[source] || source;
    const baseUrl = buildUrl('primary', 'backend');
    const params = {};
    if (backendSource === 'kg') {
        const types = musicInfo._types || {};
        params.source = 'kg';
        params.quality = quality || '';
        params.songmid = musicInfo.songmid || musicInfo.id || '';
        params.albumId = musicInfo.albumId || '';
        params.mainHash = musicInfo.hash || '';
        if (types[quality]?.hash) params.hash = types[quality].hash;
    } else {
        params.source = backendSource;
        params.name = musicInfo.name || '';
        params.singer = musicInfo.singer || '';
        params.songmid = musicInfo.songmid || musicInfo.id || '';
        params.interval = musicInfo.interval || '';
        params.albumName = musicInfo.albumName || musicInfo.album || '';
        params.quality = quality || '';
    }
    const query = Object.keys(params).map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
    const url = `${baseUrl}?${query}`;
    const resp = await httpFetch(url, { method: 'GET', timeout: 8000 });

    if (resp.statusCode !== 200) throw new Error(`后端接口状态${resp.statusCode}`);

    const data = resp.body;
    if (data.code !== 200) throw new Error(data.msg || '后端无可用链接');

    // 汽水音乐专用分支 —— 抖音加密流
    if (backendSource === 'qs') {
        const d = data.data || {};
        let streamUrl = d.url || '';

        if (streamUrl && d.key && !/[?&]key=/.test(streamUrl)) {
            streamUrl += (streamUrl.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(d.key);
        }

        if (!streamUrl) streamUrl = d.source_url || '';
        if (!streamUrl) throw new Error('汽水后端未返回流媒体链接');

        return {
            url: streamUrl,
            lyric: d.lyric || d.lrc || null,
            cover: d.cover || d.picture || d.album_pic || null,
        };
    }

    if (!data.url) throw new Error(data.msg || '后端无可用链接');
    const finalUrl = processKwEncryptedUrl(data, backendSource);
    return { url: finalUrl, lyric: data.lrc || null, cover: data.picture || null };
}

// -------------------- 核心：获取音乐URL --------------------
async function fetchMusicUrl(source, musicInfo, quality) {
    const id = musicInfo.hash ?? musicInfo.songmid ?? musicInfo.id;
    if (!id) throw new Error('缺少 songId');
    let actualQuality = mapQuality(quality, MUSIC_QUALITIES[source] || ['128k','320k','flac']);

    if (source === 'kw' && !KW_DECRYPT_PROXY.allowEncryptedLossless) {
        actualQuality = mapQuality(quality, ['128k','320k','flac']);
    }

    let result = { url: '', lyric: null, cover: null };
    let lastError = '';
    const chkszEnabled = !!(CHKSZ_CONFIG.apikey && CHKSZ_CONFIG.apikey.trim());

    // --- 酷我音乐 ---
    if (source === 'kw') {
        // 统一走本站取链：音质兜底、短链签名、加密解密都在服务端完成，
        // 插件里不再直连酷我，避免本地链路失效时整首放不出来。
        try {
            result = await getUrlFromBackend('kw', musicInfo, actualQuality);
        } catch (e) {
            lastError = `酷我取链失败: ${e.message}`;
        }
    }
    // --- 网易云音乐 ---
    else if (source === 'wy') {
        if (chkszEnabled && CHKSZ_CONFIG.enableNetease) {
            try {
                result = await getWyChkszUrl(id, actualQuality);
            } catch (e) {
                lastError = `chksz网易失败: ${e.message}`;
            }
        }

        if (!result.url) {
            try {
                result = await getUrlFromBackend('wy', musicInfo, actualQuality);
            } catch (e) {
                lastError = `后端聚合失败: ${e.message}`;
            }
        }

        if (!result.url && GD_SUPPORTED_QUALITIES.has(actualQuality)) {
            try {
                result = await getWyGDUrl(id, actualQuality);
            } catch (e) {
                lastError = `GD接口失败: ${e.message}`;
            }
        }
    }
    // --- QQ 音乐 ---
    else if (source === 'tx') {
        if (chkszEnabled && CHKSZ_CONFIG.enableQQ) {
            try {
                result = await getTxChkszUrl(musicInfo, actualQuality);
            } catch (e) { lastError = `chksz QQ失败: ${e.message}`; }
        }

        if (!result.url) {
            try {
                result = await getUrlFromBackend(source, musicInfo, actualQuality);
            } catch (e) { lastError = `后端失败: ${e.message}`; }
        }

        if (!result.url) {
            lastError = 'QQ 音乐音源部分时段不可用（上游接口收紧），会尽量维持；'
                + '建议优先使用网易云 / 酷狗 / 酷我 / 咪咕'
                + (lastError ? `｜${lastError}` : '');
        }
    }
    // --- 汽水音乐 ---
    else if (source === 'qs') {
        try {
            result = await getUrlFromBackend('qs', musicInfo, actualQuality);
        } catch (e) {
            lastError = `汽水后端失败: ${e.message}`;
        }
    }
    // --- 其他平台 ---
    else {
        try {
            result = await getUrlFromBackend(source, musicInfo, actualQuality);
        } catch (e) { lastError = `后端失败: ${e.message}`; }
    }

    extraCache.set(id, { lyric: result.lyric, cover: result.cover });

    const trimmedUrl = typeof result.url === 'string' ? result.url.trim() : '';
    if (typeof result.url !== 'string' || trimmedUrl.length < 1 || !trimmedUrl.match(/^https?:\/\//i)) {
        throw new Error(lastError || '获取播放链接失败');
    }

    return trimmedUrl;
}

// -------------------- 更新检查 --------------------
async function checkUpdate() {
    // 连不上更新服务时给用户一个明确提示，避免静默失败让人误以为已是最新。
    const manualUpdateUrl = 'https://' + URL_CONFIG.domains.primary + URL_CONFIG.paths.update;
    const alertManual = () => {
        try {
            send(EVENT_NAMES.updateAlert, {
                log: '无法连接到服务器，请手动查看更新',
                updateUrl: manualUpdateUrl
            });
        } catch (_) {}
    };
    try {
        const resp = await httpFetch(
            buildUrl('primary', 'version') + '?ver=' + encodeURIComponent(SCRIPT_VERSION),
            { timeout: 5000 }
        );
        if (resp.statusCode === 200 && resp.body && resp.body.update_url) {
            send(EVENT_NAMES.updateAlert, {
                log: resp.body.changelog || resp.body.message || `发现新版本 ${resp.body.version || ''}`,
                updateUrl: resp.body.update_url
            });
        } else if (resp.statusCode !== 200) {
            // 服务返回异常状态（5xx 等），同样视为更新服务不可用
            alertManual();
        }
    } catch (e) {
        // 网络层连不上（DNS / 超时 / 拿不到令牌）时提示手动查看更新
        alertManual();
    }
}

// -------------------- 启动连通性自检 --------------------
// 启动时并行探测配置里的所有域名，把状态/耗时直接打到日志，方便排查 DNS 与网络问题。
// 用裸 request（不带令牌），只测连通性；成功失败都不影响插件初始化。
async function probeDomains() {
    const entries = Object.keys(URL_CONFIG.domains).map((key) => [key, URL_CONFIG.domains[key]]);
    const tasks = entries.map(([key, host]) => new Promise((resolve) => {
        const url = `https://${host}/`;
        const t0 = Date.now();
        let done = false;
        let timer = null;
        const finish = (line) => {
            if (done) return;
            done = true;
            if (timer) { try { clearTimeout(timer); } catch (e) {} }
            try { console.log(line); } catch (e) {}
            resolve(line);
        };
        try { timer = setTimeout(() => finish(`[星海连通性] ${key}(${host}): 超时(>3.5s)`), 3500); } catch (e) {}
        request(url, { method: 'GET', timeout: 3000, headers: { 'User-Agent': 'lx-music' } }, (err, resp) => {
            const ms = Date.now() - t0;
            if (err) return finish(`[星海连通性] ${key}(${host}): 失败 - ${err.message || err} (${ms}ms)`);
            finish(`[星海连通性] ${key}(${host}): HTTP ${resp && resp.statusCode} (${ms}ms)`);
        });
    }));
    try { await Promise.all(tasks); } catch (e) {}
}

// -------------------- 事件处理 --------------------
on(EVENT_NAMES.request, async ({ action, source, info }) => {
    if (!source || !MUSIC_QUALITIES[source]) throw new Error(`不支持的音乐源: ${source}`);

    if (action === 'musicUrl') {
        if (!info?.musicInfo || !info.type) throw new Error('参数不完整');
        return fetchMusicUrl(source, info.musicInfo, info.type);
    }

    const id = info?.musicInfo?.hash ?? info?.musicInfo?.songmid ?? info?.musicInfo?.id;
    const cached = extraCache.get(id);
    if (action === 'lyric') return cached?.lyric ? { lyric: cached.lyric, tlyric: '' } : null;
    if (action === 'pic') return cached?.cover || null;
    throw new Error(`不支持的操作: ${action}`);
});

// -------------------- 启动 --------------------
(async () => {
    deviceId = generateDeviceId();
    clientHeader = buildClientHeader();
    ensureTokenFresh();
    availablePlatforms = ['wy', 'tx', 'kg', 'kw', 'mg', 'qs'];
    const sources = {};
    availablePlatforms.forEach(p => { sources[p] = { name: PLATFORM_NAMES[p], type: 'music', actions: ['musicUrl', 'lyric', 'pic'], qualitys: MUSIC_QUALITIES[p] }; });
    send(EVENT_NAMES.inited, { openDevMode: false, status: true, sources });
    // [BITCHORD-PATCH] BitChord 模块引擎按需重建（每个引擎独立 VM），
    // 域名探测 / IP 上报 / 更新检查在每次加载时都会空跑一轮请求，
    // 纯属噪音，全部裁掉；只保留令牌预取。
    // probeDomains();
    // fetchIp();
    // checkUpdate();
})();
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
