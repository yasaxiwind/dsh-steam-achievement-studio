# Steam 成就工坊 — DSH 插件

一个面向 DeepSeek Harness（DSH）的**纯手动** Steam 成就管理器。插件内置
SamRewritten CLI v1.6.9（Windows x64）作为隐藏助手：浏览与筛选 Steam 库、
手动管理所选成就、核对危险区批量操作，并把备份、还原点与操作历史保存在本机。

**当前版本：`0.5.0`** · [更新日志](./CHANGELOG.md) · [验证记录](./VERIFICATION.md) · [发布清单](./RELEASE.md)
**许可证：[GPL-3.0-only](./LICENSE)** · [源代码](https://github.com/yasaxiwind/dsh-steam-achievement-studio) · [第三方声明](./THIRD_PARTY_LICENSES/README.md)

![Steam 成就工坊：封面墙、成就列表与已解锁奖章（合成示意图）](docs/preview.svg)

> 预览图是自包含、无文字合成插图，不是任何人的 Steam 库截图；仓库不包含真实账号数据、真实封面或个人信息。

## 功能

- **浏览 Steam 库**：竖版封面画廊或紧凑列表，右侧详情面板显示成就进度。
- **筛选与搜索**：全部 / 未解锁 / 已解锁 / **稀有 (<10%)** / 受保护，按名称、描述或 ID 搜索。官方 Steam 封面/图标可选，失败时有占位图；**经典无图列表**不发出任何图片请求。
- **手动选择**：逐项勾选非受保护成就，或用 **全选当前** 选中当前筛选/搜索中所有可见的非受保护项；受保护行有标记且不可选。
- **解锁所选 / 重新锁定所选**：确认弹窗列出游戏、动作、项目与风险；首次焦点在 **取消**。Host 读取最新状态签发一次性、120 秒、绑定 action/AppID/ID 的 token；若实时预览与弹窗不同或出现跳过项，UI 会展示 Host 最终清单并再次要求确认。每次写入前自动备份，按 **每批 ≤50 个显式成就 ID** 执行，然后回读。批次失败会停止后续批次并如实把未尝试项记为 `skipped: not-executed`，部分或未通过回读的操作不会显示为成功。
- **危险区：解锁全部 / 重新锁定全部**：折叠的独立区域，绝不是主按钮。必须输入精确短语 `UNLOCK <AppID>` 或 `LOCK <AppID>`（区分大小写、单空格），之后仅做**只读的实时清单核对**并显示修改/跳过明细；只有你在最终复核弹窗确认后才写入。产品级“全部”由 Host 计算可执行的非受保护 ID，再分批显式解锁/锁定，**绝不调用引擎 unlock-all/lock-all**。重新锁定全部不会清空统计、不会动受保护或原本未解锁项。每次全部操作最多接受 5,000 个可执行 ID。
- **备份、导出、导入与还原**：手动备份，以及解锁/锁定/还原前的自动备份，保存在本机数据目录。备份可以导出为原始 JSON 下载；可以导入经 Host 校验的单游戏备份，保存为新的 `imported-….json`。**导入不会写入 Steam**；只有在单独确认还原后才会应用。还原恢复备份中的成就状态**以及可写统计值**，**不恢复历史解锁时间**；还原前还会自动再备份一次。
- **操作历史**：本地追加写入 `history.jsonl`，记录备份、解锁、锁定、还原、导入与全部操作，以及逐项结果/原因和回读状态，可在 **操作记录** 中查看。
- **设置与告知**：本地/UTC 时间显示、引擎与 Steam 状态及重新检测、本地数据目录、Steam 语言说明、视图与图片设置、风险告知和无自动执行声明。
- **关于与开源许可**：页脚的只读弹窗展示 GPL-3.0-only 声明、版权、无担保声明、对应源码获取方式、GPLv3 全文以及第三方许可摘要。

## 安装

前置条件：

- Windows x64，已安装 Steam 且已启动登录。
- 支持插件的 DeepSeek Harness（`engines.dsh: >=0.3.0-rc.4 <0.4.0`；已在 DSH `0.3.0-rc.4` 验证）。
- Node.js 仅用于仓库测试/检查，运行插件不需要。

从公开发布安装：

```sh
dsh plugin add dsh-steam-achievement-studio@0.5.0
```

或在 **设置 → 插件 → + 添加插件** 中输入包名。也可安装 GitHub Release 资产
`dsh-steam-achievement-studio-0.5.0.tgz`：

```sh
dsh plugin add ./dsh-steam-achievement-studio-0.5.0.tgz
```

安装后在侧边栏打开 **Steam 成就工坊**。本地开发链接安装请用独立 profile：`dsh plugin add .`。

## 使用说明

1. 在画廊或列表中选择游戏、勾选非受保护成就。
2. **解锁所选 / 重新锁定所选** 打开确认弹窗；初始焦点在取消。取消、Escape 或点击背景不会发送确认或写入请求。
3. 若实时状态有变化，确认后会出现 **请再次确认最终修改清单**，核对项目与跳过原因后再确认；结果弹窗显示成功/失败/跳过数量、回读状态与写前备份文件名。
4. **危险区** 中解锁全部需要输入 `UNLOCK <AppID>`（例如 `UNLOCK 123456`），重新锁定全部需要 `LOCK <AppID>`。短语不匹配时核对按钮禁用，Host 也会以 `INVALID_CONFIRMATION` 拒绝；实时核对本身不写入，仍必须在最终复核中手动确认。
5. **备份 / 还原备份**：手动备份、导出行、导入单游戏 JSON。导入只加入本地列表并记录 `import-backup`；还原前必须确认弹窗说明。
6. **设置** 可切换本地/UTC 时间并查看状态、数据目录与风险告知；页脚 **关于与开源许可** 查看法律声明。

### 风险与使用边界

手动修改 Steam 成就有可能违反 Steam 订户协议或具体游戏规则，存在账号风险。本项目不保证账号安全、不绕过受保护成就、不是反作弊绕过工具。请仅在你能承受风险的游戏/账号上使用；不要用于 VAC 竞技在线、多人或重要账号。备份包含游戏数据，请勿公开分享或上传到问题报告。

**插件不提供任何 Agent 工具、提示词、hook、定时器、计划任务或自动/后台写入。** 所有解锁、重新锁定、全部操作、还原和导入都由你在 UI 中手动发起。自动化测试只使用 FakeBridge 与隔离的 Fake fetch/jsdom，不接触 Steam 或真实插件数据；真实写入验证由维护者手动完成。

## 数据与隐私

本机数据目录：`%LOCALAPPDATA%\DSH\steam-achievement-studio\`（无 `LOCALAPPDATA` 时回退 `~/.dsh/steam-achievement-studio/`）：

- `backups/`：原始 SamRewritten 导出 JSON 和 `.meta.json` 旁文件。
- `history.jsonl`：只追加的本地历史。

不收集遥测、不上传成就/统计/备份/凭据，不索取 Steam 密码或 API key。开启官方图片时浏览器会向 Steam CDN 请求公开图片（URL 含所选 AppID/成就 ID）；关闭图片或选择经典无图列表则不请求图片。确认 token 只存在 Host 内存。

## 限制与已知后续项

- 历史只追加，尚无自动轮转/压缩；大规模操作会产生很大的历史条目，读取时先整文件读入再按 limit 截取。
- 桥接层 `buildImportArgs` 只接受 store 校验生成的本地路径，但不自行再次验证路径位于 backups 目录（纵深防御；HTTP 不可传任意路径）。
- 已选确认服务上限 5,000 个 ID，但 JSON body 传输上限 256 KB，超长 ID 会先触发 413。导入 content 上限 2,000,000 字符，外层 JSON body 上限 2.5 MiB，转义字符很多的文件可能先触达传输上限；普通导出远小于此。
- 只读 GET 路由不参与写 busy 锁。
- 还原回读只比较备份中 permission 为 0 的成就，不会清除备份之后新增的成就；统计恢复结果单独列在还原摘要中。
- 自动化测试不能替代所有真实 Steam/游戏环境。内置引擎是第三方软件；构建来源与实际核验范围见 [BUILDING.md](./BUILDING.md) 与 [VERIFICATION.md](./VERIFICATION.md)。请先用自己的备份并在低风险测试游戏上尝试。

## 许可与对应源码

本项目整体以 **GNU GPL v3.0 only**（`GPL-3.0-only`）发布，包含未修改的
**SamRewritten CLI v1.6.9**（PaulCombal 与贡献者，GPL-3.0-only）。本项目是非官方集成，不隶属于 Valve 或 SamRewritten，也不受其背书。Steam 是 Valve Corporation 的商标。

- **许可证全文**：[LICENSE](./LICENSE)（也显示在“关于与开源许可”弹窗）。
- **归因、无担保声明与第三方声明**：[NOTICE](./NOTICE) 与 [THIRD_PARTY_LICENSES/README.md](./THIRD_PARTY_LICENSES/README.md)。目录包含锁定 Cargo crate 的原始许可文件、SPDX 标准文本、Rust 工具链通知与额外上游通知；适用范围与已知证据缺口见该 README。
- **完整对应源码**：npm 包内已原样附带官方 SamRewritten v1.6.9 tag 源码归档 `engine/source/SamRewritten-v1.6.9-source.tar.gz`（tag `v1.6.9`，commit `79b02ed036588c0989bdae73799af1a5625e09f0`，SHA-256 `5a89462a0af0f98a54de35aab88210cf77f7d678b6bccc6d79dab5148c53ad15`）。插件自身 Host/Client JavaScript 就是可编辑的首选源码形式，随 npm 包与公开仓库发布；布局与引擎重建命令见 [BUILDING.md](./BUILDING.md)。GitHub Release 还附带 `dsh-steam-achievement-studio-0.5.0-source.tar.gz`（完整源码树、解压的上游源码以及 256 个带有上游许可原文的锁定 `.crate` 归档；构建脚本优先使用本地缓存，否则从 crates.io 下载并校验 Cargo.lock checksum，失败即中止。4 个未激活且归档内无许可原文的 Android/JNI 相关 crate 不随源码包再分发，仍可由 Cargo.lock 从 crates.io 获取）。
- 内置二进制为官方未修改的 SamRewritten release 资产（`fb25399bf26b03382f9c01ac8442cf2cc01d439a83616f39ae167fcac82f1348`）；本次没有自行重新构建，证据与限制见 [BUILDING.md](./BUILDING.md)。许可与源码材料是工程合规准备，不构成法律意见；再分发前请自行复核。

## 开发与验证

```sh
npm ci --ignore-scripts   # 仅测试依赖：react、react-dom、jsdom
npm test                  # 语法 + 129 后端 fake 测试 + 11 个 jsdom/Fake-fetch UI 场景 + SSR smoke
npm run verify:package    # 清单、files、语言/详情文档、许可/通知、哈希
npm run release:check     # test + verify + market/legal 快照检查
npm pack                  # 本地发布 tarball
npm run release:assets    # tarball + 完整源码归档 + SHA256SUMS.txt + RELEASE.json
```

测试不调用真实 Steam 写命令、不需要 Steam 登录，也不改动 `%LOCALAPPDATA%\DSH\steam-achievement-studio`。实际核验记录见 [VERIFICATION.md](./VERIFICATION.md)，安全模型见 [SECURITY.md](./SECURITY.md)。任何上传动作都记录在 [RELEASE.md](./RELEASE.md)，构建和测试脚本不会自动执行发布。

## 致谢

- [SamRewritten](https://github.com/PaulCombal/SamRewritten)（PaulCombal 与贡献者）— GPL-3.0-only，作为 CLI 助手原样内嵌。
- Steam 游戏与成就名称/封面图标在运行时从本地 Steam 客户端及 Valve 公共 CDN 读取，本包不再分发 Steam 美术资源。
