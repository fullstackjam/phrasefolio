# AGENTS.md

`phrasefolio` 是部署在 Cloudflare Workers + D1 的个人英语积累笔记本（`https://phrasefolio.fullstackjam.com`）。详细认证与部署说明见 [README.md](README.md)。

## 常用命令

要求 Node.js 22+，包管理器固定为 `npm`（`package-lock.json`）。

```bash
npm ci                                  # 安装依赖
npm run lint                            # Biome 严格检查（警告视为错误）
npm test                                # 运行全部 Vitest 测试（无需生产凭据）
npx vitest run tests/auth.test.js       # 运行单个测试文件
npm run test:smoke                      # Playwright 关键视口冒烟检查
npm run dev                             # 应用本地 D1 迁移并启动 wrangler dev
npm run upload-version -- --dry-run     # CI 同款 Worker 打包干跑检查
```

本地需要原始笔记数据时，将私人 `notebook.csv` 放根目录并运行 `python3 scripts/seed.py` 生成 `migrations/0002_seed.sql`（两者均已 gitignore）。

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `src/worker.js` | Worker 入口、路由分发、静态资源托管 |
| `src/access.js` | Cloudflare Access RS256 JWT 校验（`jose`）与服务令牌鉴权 |
| `src/entries.js` | D1 笔记读写与认识状态更新 |
| `src/comparisons.js` | 同组「相近表达」对照分组逻辑 |
| `public/` | 前端单栏阅读页、样式、脚本与 `_headers` |
| `migrations/` | D1 SQL 结构迁移（`0001_schema.sql` 等） |
| `scripts/` | 部署脚本 `deploy.mjs`、冒烟测试 `smoke-browser.mjs`、本地导入 `seed.py` |
| `tests/` | Vitest 单测与 happy-dom 浏览器测试 |

## 项目硬约束（Never）

- **保护生产 D1 绑定**：`wrangler.jsonc` 中 `database_name` 必须保持 `phrasefolio`、`database_id` 必须保持 `57449379-e549-4d5f-ae36-07f0707c0a27`。严禁在生产账号执行 `wrangler d1 create`，严禁清空或替换该 `database_id`。
- **仅保留 Cloudflare Access 鉴权**：不恢复访问令牌表单、`sessionStorage` 令牌或 `ACCESS_ENABLED=false` 旁路。`Authorization: Bearer`、`CF-Access-Client-Id` 与 `Cf-Access-Authenticated-User-Email` 本身均不得放行；JWKS 固定为 `https://fullstackjam.cloudflareaccess.com/cdn-cgi/access/certs`，不得由请求头/Cookie/变量覆盖。
- **主机名与写入边界**：仅 `https://phrasefolio.fullstackjam.com` 返回页面和数据，`workers.dev` 与预览域名一律返回 `401`。`POST /api/entries` 仅接受服务令牌 JWT（`common_name === ACCESS_SERVICE_CLIENT_ID`、`sub` 为空、无邮箱）。
- **私人数据不入库**：不将 `notebook.csv`、`migrations/0002_seed.sql` 或凭据移入 `public/` 或提交到 Git。

## CI/CD 与确认边界

- PR 触发 `.github/workflows/worker-version.yml` 执行 `lint`、`test`、`test:smoke` 与 `--dry-run` 打包检查；合入或推送 `main` 会上传版本并切流到 100% 生产流量。
- **先确认**：推送 `main`、执行 `npm run deploy`、对远程 D1 执行迁移/写入，或调整生产流量/回滚版本。

## 交付验证

提交前至少运行：

```bash
npm run lint
npm test
npm run test:smoke
```

改动构建或 `wrangler.jsonc` 时，额外运行 `npm run upload-version -- --dry-run`。
