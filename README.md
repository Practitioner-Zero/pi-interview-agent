<p align="center">
  <a href="https://pi.dev">
    <img alt="pi logo" src="https://pi.dev/logo-auto.svg" width="128">
  </a>
</p>
<p align="center">
  <a href="https://discord.com/invite/3cU7Bz4UPx"><img alt="Discord" src="https://img.shields.io/badge/discord-community-5865F2?style=flat-square&logo=discord&logoColor=white" /></a>
  <a href="https://www.npmjs.com/package/@earendil-works/pi-coding-agent"><img alt="npm" src="https://img.shields.io/npm/v/@earendil-works/pi-coding-agent?style=flat-square" /></a>
</p>

> New issues and PRs from new contributors are auto-closed by default. Maintainers review auto-closed issues daily. See [CONTRIBUTING.md](CONTRIBUTING.md).

# Pi Geek Interviewer · 极客求职 & 源码级模拟面试拷打 Agent

> 基于 MIT 开源协议项目 **[badlogic/pi-mono](https://github.com/badlogic/pi-mono)**（`@earendil-works/pi-agent-core`、`@earendil-works/pi-ai`、`@earendil-works/pi-schema`、`@earendil-works/pi-coding-agent`）深度价值化二开的 **源码级技术面试模拟拷打工作台（React 19 + TypeScript Web 控制台 + 交互式 CLI + 原生 Pi 扩展）**。

告别脱离代码的泛化八股文问答——**Pi Geek Interviewer (CodeGrill)** 直接对候选人本地代码仓库进行 **TypeScript 7 原生编译器 AST 与跨文件调用图（Call Graph）分析** 与 **`git log --numstat` 提交历史演进挖掘**，结合真实目标岗位 **JD 8 维工程能力模型**，针对你自己写下的每一处高复杂度分支、并发 `await` 挂起点、错误处理边界发起**精确到文件路径与行号（`file:Lstart-Lend`）的多轮连环追问**，并通过 Node 24 原生 `node:sqlite` 将暴露出的技术盲区持久化沉淀至本地复盘库。

---

## 核心二开特性 (Core Capabilities)

1. **本地代码仓库真实源码 AST + Git 历史深度扫描 (`apps/interview-workbench/src/repo-scanner.ts`)**
   - 解析真实 TypeScript/JavaScript/Python/Go/Rust 源码模块拓扑与符号（Function / Class / Method / Hook）。
   - 提取分支复杂度、`await` 并发挂起点、`AbortSignal` 取消透传、集合内存持有、类型断言与信任边界特征，叠加 Git 高频变更（Churn）锁定 **面试官高概率狙击热点**。
2. **真实岗位 JD 解析与 8 维源码证据链对齐 (`apps/interview-workbench/src/jd-aligner.ts`)**
   - 内置一线团队典型 JD 预设（AI Agent 基础设施 P7、资深全栈 TS/React 架构师、开源工具链研发），并支持任意自定义 JD 粘贴。
   - 输出 **8 维工程能力匹配矩阵**、精确到行号的 **简历高光举证锚点** 以及 **高危被狙击软肋预警**。
3. **基于 `pi-agent-core` 的源码行级追问拷打循环 (`apps/interview-workbench/src/griller-agent.ts`)**
   - 真实驱动 `@earendil-works/pi-agent-core` 的 `Agent` 循环，挂载 `read_repo_lines`、`inspect_file_git_log`、`find_symbol_references`、`persist_blind_spot` 四大工具。
   - **三阶递进压迫状态机**：`一轮初探 (Probe)` -> `二轮深挖漏洞 (Follow-up Depth)` -> `三轮极限故障施压 (Stress Boundary)`，按 **原理准确度 / 边界与异常 / 架构取舍 / 表达清晰度** 四维打分。
   - **双擎无缝切换**：既支持 **零 API Key 开箱即用的 AST Deterministic Engine**，也支持通过 `@earendil-works/pi-ai` 接入 OpenAI / DeepSeek / Anthropic / Google Gemini 实时流式推理。
4. **SQLite 盲区持久化复盘面板 (`apps/interview-workbench/src/blindspot-store.ts` & React 19 Web Console)**
   - 基于 Node 24 原生 `node:sqlite` 持久化存储所有面试场次、轮次记录与暴露的 `P0/P1/P2` 源码盲区。
   - 内置艾宾浩斯间隔复习调度（`待攻克 Open` -> `复盘中 Reviewing` -> `已掌握 Mastered`）、自信度评级、个人复盘笔记与 **一键导出 Markdown 复盘报告**。
5. **多端协同形态**
   - **React 19 + TypeScript Web 控制台**（SSE 实时流式展示 Pi-Agent 工具调用轨迹与源码切片）
   - **独立交互式终端 CLI**（`scan` / `align` / `grill` / `blindspots` / `export` / `serve`）
   - **原生 Pi Coding Agent 扩展**（`.pi/extensions/interview-griller.ts`，在 `pi` CLI 中自动注册 `interview_repo_scan`、`interview_jd_align` 工具与 `/blindspots` 命令）

```mermaid
flowchart LR
    Repo["本地代码仓库 + Git History"] --> Scanner["AST & Git Churn 深度扫描器"]
    JD["真实岗位 JD"] --> Aligner["8 维能力对齐 & 软肋预警引擎"]
    Scanner --> Aligner
    Aligner --> Agent["pi-agent-core 行级拷打 Agent"]
    Agent -->|"read_repo_lines / git_log / refs"| Repo
    Agent -->|"persist_blind_spot"| SQLite[("node:sqlite 盲区持久化库")]
    Agent <-->|"REST + SSE 流式事件"| WebUI["React 19 + TS Web 控制台"]
    Agent <--> CLI["交互式终端 CLI / Pi Extension"]
    SQLite <--> WebUI
```

---

## 快速启动 (Quick Start)

> 环境要求：**Node.js >= 22.19.0**（推荐 Node 24+，原生支持 TypeScript 类型擦除执行与 `node:sqlite`）。

```bash
# 1. 安装依赖（遵循上游安全规范，禁用第三方生命周期脚本）
npm install --ignore-scripts

# 2. 一键构建并启动 React + TS 极客面试 Web 控制台（默认 http://127.0.0.1:4310）
npm run interview:web

# 3. 命令行深度扫描任意本地代码仓库的 AST 复杂度与 Git 演进热点
npm run interview -- scan .

# 4. 命令行运行真实岗位 JD 与本地仓库源码证据对齐报告
npm run interview -- align . --jd ai-agent-infra-p7

# 5. 在终端直接开启交互式「源码行级追问拷打循环」
npm run interview -- grill ./packages/agent --jd ai-agent-infra-p7

# 6. 查看 SQLite 盲区持久化复盘库或导出 Markdown 复盘报告
npm run interview -- blindspots
npm run interview -- export --out retro.md

# 7. 运行类型检查、Web 构建、自动化测试与 5 项 Benchmark/Eval 评测套件
npm run interview:check
npm run interview:build
npm run interview:test
npm run interview:eval
```

### 配置在线大模型（可选）

默认启用零配置 **AST Deterministic Engine**（无需任何 API Key 即可完整运行源码行核查工具链、连环追问与盲区入库）。如需启用 `@earendil-works/pi-ai` 在线大模型流式拷打，可在 Web 控制台右上角点击引擎按钮配置，或设置环境变量：

```bash
# OpenAI / DeepSeek / 任意 OpenAI-Compatible 接口
export INTERVIEW_API_KEY="sk-..."
export INTERVIEW_BASE_URL="https://api.openai.com/v1"
export INTERVIEW_MODEL="gpt-4o"

# 或直接使用 ANTHROPIC_API_KEY / GEMINI_API_KEY
```

---

## 开源协议与上游致谢 (License & Upstream Attribution)

> **历史说明**：本仓库首个提交为 `badlogic/pi-mono@246f36a` 的快照基线，第二个提交为二开内容。为避免 OAuth 令牌无 `workflow` 权限被拒，快照中**未包含**上游 `.github/workflows/`；完整上游历史请查看 `upstream` 远程。

本项目基于 **[badlogic/pi-mono](https://github.com/badlogic/pi-mono)**（`upstream` 远程分支）进行二次开发，同样采用 **MIT License** 开源。
完整保留原项目版权声明 `Copyright (c) 2026 Earendil Inc.`（详见根目录 [LICENSE](LICENSE)）。

---

## Upstream Pi Monorepo Documentation

Pi is a minimal, extensible agent harness that you can make your own.

Adapt Pi to your workflows, not the other way around. Customize Pi with [extensions](packages/coding-agent/docs/extensions.md), [skills](packages/coding-agent/docs/skills.md), [prompt templates](packages/coding-agent/docs/prompt-templates.md), and [themes](packages/coding-agent/docs/themes.md). Bundle them as [Pi packages](packages/coding-agent/docs/packages.md) and share via npm or git.

Pi ships with powerful defaults but skips features like sub-agents and plan mode. Ask Pi to build what you want, or install a package that does it your way.

Use Pi [interactively](packages/coding-agent/docs/usage.md), automate it in [print or JSON mode](packages/coding-agent/docs/cli.md), control it over [RPC](packages/coding-agent/docs/rpc.md), or build apps with the [Pi TypeScript SDK](packages/coding-agent/docs/sdk.md). See [OpenClaw](https://github.com/OpenClaw/OpenClaw) for a real-world integration.

## Getting started

Install the command-line interface:

```bash
curl -fsSL https://pi.dev/install.sh | sh
```

On Windows:

```shell
powershell -c "irm https://pi.dev/install.ps1 | iex"
```

The installer pins all dependencies and updates Pi with `pi update`. Alternatively, install directly with npm, which does not pin transitive dependencies:

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

Pi requires Node.js 22.19 or newer. The macOS, Linux, and Windows installers can install it if needed. Pi does not require dependency lifecycle scripts for a normal npm installation.

Start Pi in the directory where you want it to work:

```bash
cd /path/to/project
pi
```

For a built-in AI provider, run `/login` inside Pi to connect a subscription or API key. Then give Pi a task.

See the [documentation](https://pi.dev/docs/latest) for full setup and usage instructions, or [visit pi.dev](https://pi.dev) for demos.

## Run with Nix

```bash
nix run github:earendil-works/pi/stable
```

`stable` points at the latest release. Install it with `nix profile add github:earendil-works/pi/stable` and update with `nix profile upgrade pi`. Use a release tag such as `github:earendil-works/pi/v1.0.0` to pin a version, or `github:earendil-works/pi` for unreleased changes on `main`. Nix builds Pi from source.

Supports ARM64 and x86-64 on Linux and macOS. Use `nix build .` or `nix run .` to build or run your checkout.

Nix builds are offline, so the bundled model data comes from a pi.dev model catalog revision pinned in `nix/model-catalog.json`. At runtime, Pi still overlays newer catalog data from pi.dev as usual. The Nix workflow replaces the pin on `main` when it no longer matches the checkout, for example after a provider is added or gains a new model type. To refresh it by hand:

```bash
npm run update:model-catalog-pin
```

## Packages

This monorepo contains the Pi CLI and its supporting libraries.

| Package | Description |
|---------|-------------|
| **[@earendil-works/chord](packages/chord)** | Object runtime for apps across processes: contracts, documents, a store, links, plugins with hot reload, HTTP, workers, web and terminal clients |
| **[@earendil-works/pi-telemetry](packages/telemetry)** | Vendor-neutral telemetry contracts, reference adapter, conformance tests, and typed schemas |
| **[@earendil-works/pi-ai](packages/ai)** | Unified multi-provider LLM API (OpenAI, Anthropic, Google, etc.) |
| **[@earendil-works/pi-durable](packages/durable)** | Durable conversation, task, and document runtime |
| **[@earendil-works/pi-agent-core](packages/agent)** | Agent runtime with tool calling and state management |
| **[@earendil-works/pi-coding-agent](packages/coding-agent)** | Interactive coding agent CLI |
| **[@earendil-works/pi-tui](packages/tui)** | Terminal UI library with differential rendering |

For Slack/chat automation and workflows see [earendil-works/pi-chat](https://github.com/earendil-works/pi-chat).

## Permissions & Containerization

Pi does not include a built-in permission system for restricting filesystem, process, network, or credential access. By default, it runs with the permissions of the user and process that launched it.

If you need stronger boundaries, containerize or sandbox Pi. See [packages/coding-agent/docs/containerization.md](packages/coding-agent/docs/containerization.md) for three patterns:

- **Gondolin extension**: keep `pi` and provider auth on the host while routing built-in tools and `!` commands into a local Linux micro-VM.
- **Plain Docker**: run the whole `pi` process in a local container for simple isolation.
- **OpenShell**: run the whole `pi` process in a policy-controlled sandbox.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines and [AGENTS.md](AGENTS.md) for project-specific rules (for both humans and agents).  Longer term plans for Pi can also be found in [RFCs](https://rfc.earendil.com/keyword/pi).

## Development

```bash
npm install --ignore-scripts  # Install all dependencies without running lifecycle scripts
npm run build         # Refresh model data, then build all packages
npm run build:offline # Rebuild using existing model data without network access
npm run check         # Lint, format, and type check
./test.sh            # Run tests (skips LLM-dependent tests without API keys)
./pi-test.sh         # Run pi from sources (can be run from any directory)
```

### Using local packages outside the monorepo

Build every public package into one coherent local artifact set:

```bash
npm run pack:packages -- --out .artifacts/pi-packages
```

This refreshes model data before building `pi-ai`. To avoid network access when
model data is already hydrated, pass `--offline-model-data`.

Then configure an external project to consume one package and resolve all of
its Pi dependencies from the same artifact set. npm is the default:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-durable \
  --package @earendil-works/pi-agent-core
cd ../my-project
npm install --ignore-scripts
```

For a pnpm project, point `--consumer` at the workspace root:

```bash
node scripts/use-local-packages.mjs \
  --manifest .artifacts/pi-packages/manifest.json \
  --consumer ../my-project \
  --package @earendil-works/pi-agent-core \
  --package-manager pnpm
cd ../my-project
pnpm install --ignore-scripts
```

Repeat `--package` for each direct dependency. The command updates the
consumer's `package.json` with content-addressed local `file:` references. It
writes transitive overrides to `package.json` for npm or `pnpm-workspace.yaml`
for pnpm. Keep the artifact directory available while installing or updating
the consumer. Re-run both commands after changing Pi source.

## Building standalone binaries from release source

GitHub releases include a versioned source archive covered by the release's `SHA256SUMS` file. Extract it and run the same build script used for the official standalone binaries:

```bash
VERSION="<release-version>"
tar -xzf "pi-${VERSION}-source.tar.gz"
cd "pi-${VERSION}"
./scripts/build-binaries.sh --offline-model-data --platform linux-x64 --out "$PWD/out"
```

The archive includes release model data and native prebuilds. `--offline-model-data` uses that model data without refreshing provider catalogs. The script installs dependencies and builds the executable with its runtime assets; pass `--skip-install` if dependencies are already provided.

## Supply-chain hardening

We treat npm dependency changes as reviewed code changes.

- Direct external dependencies are pinned to exact versions. Internal workspace packages remain version-ranged.
- `.npmrc` sets `save-exact=true` and `min-release-age=2` to avoid same-day dependency releases during npm resolution.
- `package-lock.json` is the dependency ground truth. Pre-commit blocks accidental lockfile commits unless `PI_ALLOW_LOCKFILE_CHANGE=1` is set.
- `npm run check` verifies pinned direct deps, native TypeScript import compatibility, and the generated coding-agent install lock.
- The pi.dev installer installs from `packages/coding-agent/install-lock/`, generated from the root lockfile, to pin transitive deps. The npm package does not pin transitive deps.
- Local release smoke tests and npm publication use the same tarball packer; npm publishes the validated tarballs rather than repacking workspace directories.
- Local release installs, documented npm installs, and `pi update --self` use `--ignore-scripts` where supported.
- CI installs with `npm ci --ignore-scripts`, and a scheduled GitHub workflow runs `npm audit --omit=dev` plus `npm audit signatures --omit=dev`.
- Install lock generation has an explicit allowlist for dependency lifecycle scripts; new lifecycle-script deps fail checks until reviewed.

## Share your OSS coding agent sessions

If you use Pi or other coding agents for open source work, please share your sessions.

Public OSS session data helps improve coding agents with real-world tasks, tool use, failures, and fixes instead of toy benchmarks.

For the full explanation, see [this post on X](https://x.com/badlogicgames/status/2037811643774652911).

To publish sessions, use [`badlogic/pi-share-hf`](https://github.com/badlogic/pi-share-hf). Read its README.md for setup instructions. All you need is a Hugging Face account, the Hugging Face CLI, and `pi-share-hf`.

You can also watch [this video](https://x.com/badlogicgames/status/2041151967695634619), where I show how I publish my `pi-mono` sessions.

I regularly publish my own `pi-mono` work sessions here:

- [badlogicgames/pi-mono on Hugging Face](https://huggingface.co/datasets/badlogicgames/pi-mono)

## License

MIT

### Forks and the Google AI Ultra plan sign-in

pi's Google AI Ultra plan sign-in uses a Google OAuth client that Google approved for pi only (`PI_GOOGLE_AI_ULTRA_CLIENT` in [`packages/coding-agent/src/core/client-identity.ts`](packages/coding-agent/src/core/client-identity.ts)). Forks and other apps built on pi's packages must register their own Google OAuth client and replace pi's. `@earendil-works/pi-ai` ships no client; see "OAuth Providers" in [`packages/ai/README.md`](packages/ai/README.md#oauth-providers).

<p align="center">
  <a href="https://pi.dev">pi.dev</a> domain graciously donated by
  <br /><br />
  <a href="https://exe.dev"><img src="packages/coding-agent/docs/images/exy.png" alt="Exy mascot" width="48" /><br />exe.dev</a>
</p>
