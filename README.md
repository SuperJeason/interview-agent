# 面试助手 Agent(interview-agent)

模拟面试陪练 + 简历诊断顾问双功能 Web 应用。核心原则:不引入 agent 框架,自研 replanning 循环(evaluate + decide),全部状态可持久化。

## 文档

- 设计文档:[docs/DESIGN.md](docs/DESIGN.md)(v1.4,设计定稿)——架构、核心流程、API、表结构、路线图全在此

## 当前状态

**M1 地基进行中**:骨架(config/db/types)、LLM 网关 + streaming(含单测)、知识库(分块/嵌入/检索)已完成并验证;简历解析 + 诊断 pipeline、面试循环、复盘待实施。

开发环境跑在 Docker(项目根 `docker-compose.yml`),域名 `https://interview.superjeason.qzz.io` → Caddy → `127.0.0.1:10028`。

```bash
make dev      # 全量启动(db/redis/backend,热重载)
make test     # vitest(12 用例:增量解析器 + LLM 网关容灾/重试)
make seed     # demo 用户 + 示例知识文档
make models   # 预下载嵌入模型(bge-small-zh-v1.5 → ./data/models)
```

已验收链路:注册/登录/刷新 token、健康检查、知识文档上传 → 分块 → 本地嵌入 → pgvector(HNSW)检索命中。

## 常用命令(实施后可用)
## 目录结构(详见 DESIGN.md 第 8 节)

```
backend/          # Hono + TypeScript API 服务
  src/routes/     # auth / resumes / interviews / reports / knowledge
  src/services/   # llm / knowledge / memory / resume-reviewer / interview-agent ...
  prompts/        # 资产库(面试官人设/评估/复盘),资产即功能
  scripts/        # download-models / seed
frontend/         # M3 开始:React + Vite + TS(shadcn/ui)
docs/             # 设计文档
```

## 常用命令(实施后可用)

```bash
make dev     # 启动 backend(开发模式)
make test    # vitest(mock LLM 单测 + golden set 回归)
make models  # 预下载嵌入模型(bge-small-zh-v1.5)
make up      # docker compose 启动 db/redis
```
