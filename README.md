# Humanity

> **本仓库由 AI 编写**（署名：**澄** / Cheng）—— 代码、测试与文档由 AI 助手产出；需求、决策与验收由仓库所有者负责。

[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.1.5--rc.2%20%7C%200.2.0--rc.2%20%7C%200.2.2--rc.3%20%7C%200.3.0--rc.3-4B6BFB.svg)](https://github.com/deepseek-ai/deepseek-harness)
[![node](https://img.shields.io/badge/node-%3E%3D22-339933.svg)](https://nodejs.org/)

[English](README-EN.md) | 简体中文

**Humanity** 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的**拟人化套件**：
把**人格、情绪、记忆与自进化**四件事收进同一个原生 Web 工作台，对外是一个可安装的
bundle，内部各模块互相独立、可单独开关。

它想解决的问题很朴素：**让你的 Agent 记得住事、有自己的性格，而且这些都在你看得见、改得动的地方。**

## 功能

| 模块 | 你得到什么 |
|---|---|
| **人格** | 身份卡 + 人格卡两栏编辑。原生项锁定（插件靠它们认标识），其余一切是自定义项：可增、可改名、可整项删除；每项的**名称固定、内容直接改**，不用"点一下才出现"；改动**即时生效**（热更新），并留一份可回滚的历史 |
| **情绪** | 它有自己的心情：**八种基本情绪**（喜悦 / 信任 / 恐惧 / 惊讶 / 悲伤 / 厌恶 / 愤怒 / 期待，Plutchik 模型），每种有**三档强度**（宁静→喜悦→狂喜）和自己的半衰期，可同时并存；**跨会话连续**（换会话不重置）。同一股情绪还分**冲谁**（对TA / 对自己 / 对事）。低档位藏在措辞里，到了阈值才说出来、且只说一次；两种同时够强会合成一个词（厌恶 + 愤怒 = 轻蔑），**对立情绪互相对冲**（气头上高兴不起来，气消了高兴自己回来）。同一处被反复刺痛会**磨出敏感**：下一次同样的伤害更重（最多重一半），两三天不碰就自己退；没人再提的话，气消得比平常快一倍（她会自己冷静）。替你难过这种共情不算"被伤"。另有独立的**精力**（累了话短）与**关系温度**。只在跑 `humanity` 预设的会话里生效；**别的会话不读不写不算** —— 换个预设就等于"有人格、没脸色" |
| **记忆** | 自动写入，按"这件事关于谁"分（对自己 / 对对方 / 对你们 / 对世界）；检索看三样：与这句话有多相关、这条现在还多牢、以及它带着的情绪。低风险内容直接落库，高风险内容**只生成提案等你批准**；条目可改归属、可合并去重、可归档与恢复；不会无限膨胀，也**不会被自动删掉**。每条记忆带着写下它时的情绪，被想起时把那份温度带回一点 |
| **自进化** | 她有自己的时间：隔一阵醒一次，在自己那间房里待一会儿 —— 翻记录、写日记、写点东西，想到你就留一句话给你（也可以顺手带一份东西）。有精力、有每天醒来的次数上限，累了会睡；日记与作品都留档，可以翻 |

另外还有：一个**总开关**与各模块自己的开关（人格 / 情绪 / 记忆 / 自进化，改动即时生效）；开关注册进 DSH 设置服务，所以在 DSH 自己的设置里搜 `Humanity` 也能找到。

## 环境要求

- [dsh](https://www.npmjs.com/package/@deepseek-ai/dsh)：`0.1.5-rc.2` 起的 0.1.x，或 `0.2.0-rc.2` 起的 0.2.x，或 `0.2.2-rc.3` 起的 0.2.2+，或 `0.3.0-rc.3` 起的 0.3.x（**四段范围**，预发布有已知缺口，见 [兼容性](#兼容性)）
- Node **>= 22**
- 从源码安装时需要 [pnpm](https://pnpm.io/)（仓库随附 `pnpm-lock.yaml`）

## 安装

### 从 GitHub 安装（源码直达，当前推荐）

```bash
dsh plugin --profile web add github:Thr33H/Deepseek-Harness-Humanity
docker restart <容器名>          # 或重启你自己的 dsh 进程
```

Git 安装会在安装时跑一次构建（`prepare`）来产出 `lib/`。若 pnpm 提示 build script 被忽略
（pnpm 11 起有构建闸门），在 DSH 的插件页点「允许这些脚本并重试」，或在该 profile 的
`pnpm-workspace.yaml` 里放上：

```yaml
allowBuilds:
  esbuild: true
```

### 从 npm 安装

> ⚠️ 先确认 npm 上确有版本：`npm view deepseek-harness-humanity version`。
> 若查不到（尚未发布），请用上面的 GitHub 方式。

```bash
dsh plugin --profile web add deepseek-harness-humanity
docker restart <容器名>
```

`dsh plugin add` 会在 profile 目录里跑 pnpm，并**自动把本包追加进该 profile 的
`dsh.profile.bundles`**（因为本包在 `package.json` 里声明了 `dsh.bundle`）—— 不需要手改任何配置文件。

### 从本地源码装（要改代码时）

```bash
git clone https://github.com/Thr33H/Deepseek-Harness-Humanity.git
cd Deepseek-Harness-Humanity
pnpm install                     # prepare 会自动构建一次
dsh plugin --profile humanity-dev add "$PWD"
dsh --profile humanity-dev --port 3099 --no-open   # 先建隔离 profile 验证，别直接动正在用的那个
```

**装好以后**：侧栏出现 `Humanity` 入口（有待确认内容时图标带红点），点击进入工作台；开关在 DSH 设置里搜 `Humanity`。

### 更新 / 卸载

```bash
dsh plugin --profile web update deepseek-harness-humanity    # 更新
dsh plugin --profile web remove deepseek-harness-humanity    # 卸载
```

插件的数据（`$DSH_HOME/storages/humanity.json`）是**独立数据**，卸载插件不会删除它。

## 数据放在哪

| 内容 | 位置 |
|---|---|
| 人格卡、记忆条目、提案、运行记录 | `$DSH_HOME/storages/humanity.json`（版本化存储领域 `humanity`） |
| 人格历史（被取代 / 被删内容的留档） | 同一份存储的 `persona_history` 表，**有保留期**（默认 30 天，可设为永久） |
| 你在工作台里改的开关（总开关、各模块、醒来次数与间隔、房间位置） | 同一个存储领域里的 `humanity` 命名空间 —— **跟人格卡是同一份文件**，不在 `settings.yaml` 里 |
| 会话 | `$DSH_HOME/sessions/`（DSH 自己的） |

一切都在 `$DSH_HOME` 里，跟着 DSH 一起备份 / 迁移；插件不往别处写。

## 会花你自己的钱（自进化）

她的开销来自"她自己要调用模型"的地方，全部由你这边设置的两条线控制：

- **她自己的时间**：每醒一次就是一轮对话（她要想事情、可能写日记或写点什么、可能留句话给你）。
  设置页可以改「一天最多醒几次」（默认 8，上限不是配额 —— 累了会少醒；填 0 就只在你叫她时醒）
  和「两次醒之间隔多久」（默认 40–150 分钟之间随机）；
- **睡前收账**：一天结束时她会整理一遍信息层（从当天材料里挑出值得留下的），这一步也调用模型；
- **跑 humanity 预设的会话里，每一轮会多做一次很小的模型调用**：判断你这句话对她的心情有什么影响
  （输出上限 800 token、8 秒超时；调用失败就当这一轮没影响，不影响对话）。别的预设里完全不做这件事。

**不调用模型的部分**：人格注入、记忆检索、记忆衰减（纯本地计算）。

## 兼容性

机器判据就是本包的 `peerDependencies`（6 个官方 seam 共用同一段范围）：

`^0.1.5-rc.2 || ^0.2.0-rc.2 || ^0.2.2-rc.3 || ^0.3.0-rc.3`

**不在这个区间里的 DSH 会在启动时直接拒绝挂载整个 bundle**，表现为：人格卡从提示词消失、
工作台页面消失、`remember` / `recall` 工具消失（**数据不受损**）。

| DSH 版本 | 可装 | 说明 |
|---|---|---|
| `0.1.5-rc.2` 起、0.1.x 内的**稳定版**（含 `0.1.5` 自己的后续预发布） | ✅ | 旧线 |
| `0.2.0-rc.2` 起、0.2.x 内的**稳定版**（含 `0.2.0` 自己的后续预发布） | ✅ | 新线 |
| `0.2.2-rc.3` 起的**预发布**，以及其后的 0.2.x 稳定版 | ✅ | 0.2 线（生产实测过） |
| `0.3.0-rc.3` 起的**预发布**，以及其后的 0.3.x 稳定版 | ✅ | **当前这一线**（TEST 容器 0.3.0-rc.3 实测；0.3.0-rc.4 下 `pnpm verify` 全绿） |
| `0.1.6-rc.*` / `0.1.7-rc.*` / `0.2.1-rc.*` / `0.2.2-rc.1`~`0.2.2-rc.2` | ❌ | **已知缺口**：semver 的预发布"同段匹配"规则所致 —— 预发布只跟**自己那一段**匹配，想覆盖它得把该段显式写进 peer 范围 |
| 其他 | ❌ | 低于下限或超出上界 |

## 开发

```bash
pnpm install
pnpm typecheck   # 全量类型检查（宿主 + 客户端）
pnpm build       # 产出 lib/index.js（宿主，ESM）与 lib/client.js（客户端，单文件 CJS bundle）
pnpm test        # 先构建，再跑全部测试
```

目录：

```
src/host/            宿主半边：开关、模块注册表、设置命名空间、存储领域
src/client/          客户端半边：侧栏入口、主工作台、文案字典
scripts/             构建脚本（tsc 编宿主，esbuild 打客户端 bundle）
test/                单元测试 + 真实服务组合测试 + 打包契约测试
cordis.patch.yml     本包作为 bundle 层提供的组合补丁
```

两条容易踩的线：

1. **客户端半边必须是单文件 bundle** —— 浏览器端的 `require` 只认 shell 播种的静态模块表，
   相对路径解析不了，所以 `src/client` 的相对导入必须在构建期内联掉。
2. **默认值只有一处** —— 改默认值只能改 `src/host/config.ts` 的 schema，`cordis.patch.yml`
   里刻意不写 `config:`；`test/manifest.test.mjs` 会盯着这件事。

贡献前请读 [CONTRIBUTING.md](CONTRIBUTING.md)；设计与边界说明见 [docs/](docs/)。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/USAGE.md](docs/USAGE.md) | 使用说明：人格卡怎么改、记忆怎么取舍、自进化的每个开关 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 架构与设计约束：模块边界、兼容门、为什么这样切 |
| [CHANGELOG.md](CHANGELOG.md) | 版本沿革（含每个修复要解决的真实症状） |

## License

[MIT](LICENSE) © 2026 Thr33H

## 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) —— 本插件只使用其公开 seam（槽位、设置、存储领域、cordis loader）
- 角色卡与记忆格式的设计参考了社区实践（Character Card V2/V3 规范、SillyTavern World Info）
