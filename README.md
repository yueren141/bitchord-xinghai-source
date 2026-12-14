# 星海音乐源 → BitChord 转换版

把洛雪音乐的自定义音源「星海音乐源 v3.2.23」包装成 BitChord 可以直接使用的
QuickJS 模块。**不需要修改 BitChord 的任何代码、不需要重新编译 App**，
利用 BitChord 现有的自定义模块源（Custom Module Index）机制接入。

## 文件

| 文件 | 说明 |
|------|------|
| `xinghai-bitchord.js` | 转换后的模块（LX 桥接垫片 + 星海原脚本 + BitChord 导出胶水） |
| `index.json` | BitChord 模块索引（指向上面的 JS） |

## 工作原理

```
BitChord 音源页 ──粘贴 index.json URL──▶ SourceRegistry.identify()
                                            │ 识别为 CUSTOM_MODULE
                                            ▼
                              QuickJS 沙箱加载 xinghai-bitchord.js
                                            │
                ┌───────────────────────────┼─────────────────────────┐
                ▼                           ▼                         ▼
      [头部] LX 桥接垫片          [中部] 星海原脚本           [尾部] 导出胶水
      用宿主 fetch() 实现         (逐字保留，仅裁掉两行       searchTracks → 网易云
      globalThis.lx.request       每次加载空跑的探测请求)     公开搜索（GD 备用）
      /on/send/env/utils                                      getTrackStreamUrl →
                                                              星海后端取流管道
```

- 搜索：`searchTracks` 调网易云公开搜索接口 `music.163.com/api/search/get/web`，
  结果把 曲目 ID/歌名/歌手/专辑/时长 打包进 base64url 编码的 trackId；
- 取流：`getTrackStreamUrl` 解码 trackId 后，调用星海脚本自己注册的
  LX `request` 事件处理器（和它在洛雪里的行为完全一致），
  由星海后端返回播放直链（支持 128k / 320k / FLAC，带服务器令牌自动管理）；
- 音质映射：BitChord `LOSSLESS → flac`、`HIGH → 320k`、`LOW → 128k`；
  Lossless + strict 模式下若上游只给了 mp3 会拒绝并让 BitChord 换源。

## 接入步骤

1. **托管两个文件**：把 `index.json` 和 `xinghai-bitchord.js` 放到同一个
   **HTTPS** 目录下（BitChord 沙箱要求模块与索引必须 HTTPS，本地自建可用
   `localhost`）。任选一种：
   - GitHub 仓库 / Gist（用 `raw.githubusercontent.com` 直链）
   - jsDelivr CDN：`https://cdn.jsdelivr.net/gh/<用户>/<仓库>@main/index.json`
   - 自己服务器 / NAS（需 HTTPS）
2. **在 BitChord 中添加**：音源（Sources）页面 → 添加 → 粘贴 `index.json`
   的完整 URL → Test 应显示 `1 module` → 保存并启用。
3. **使用**：直接在 BitChord 搜索框搜歌，结果即可用星海源播放；
   多源竞走时它的优先级由你在音源列表里拖动排序决定。

## 已验证（2026-12-14，Node 22 模拟 BitChord 宿主实测）

- ✅ 令牌获取 → 后端取流（320k 与 FLAC 均返回真实直链，HEAD 200 / 21MB）
- ✅ 搜索 → 解码 → 取流 → 直链可访问，全链路通过
- ✅ strict+LOSSLESS 返回的是 `.flac`
- ✅ 非法 trackId 正确报错

## 已知限制

- **搜索只产出网易云曲库**（星海后端对 wy 支持最稳）。QQ/酷狗/酷我/咪咕/
  汽水的取流能力保留在脚本里，但 BitChord 侧还没有对应搜索来源，暂用不到；
- 备用搜索链路 GD Studio 接口当前宕机（Cloudflare 521），恢复后自动生效；
- LX 源的 `lyric`/`pic` 能力未接入 BitChord（BitChord 歌词体系独立）；
- 星海自带的更新提示（updateAlert）只会打到日志，不会弹窗；
- 星海 QQ 音源部分时段不可用是上游接口问题，与本次转换无关。

## 免责声明

仅供学习交流，请支持正版。原始音源作者：万去了了 / 科学大魔王；
转换部分遵循 BitChord（GPLv3）与 LX Music Mobile（Apache-2.0）的许可证要求
随项目分发。
