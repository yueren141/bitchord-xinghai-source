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
