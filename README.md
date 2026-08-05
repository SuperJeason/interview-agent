# 面试助手 Agent(interview-agent)

模拟面试陪练 + 简历诊断顾问双功能 Web 应用。核心原则:不引入 agent 框架,自研 replanning 循环(evaluate + decide),全部状态可持久化。

## 文档

- 设计文档:[docs/DESIGN.md](docs/DESIGN.md)(v1.4,设计定稿)——架构、核心流程、API、表结构、路线图全在此

## 当前状态

目录框架已初始化,实施未开始。按 DESIGN.md 第 10 节路线图,从 **M1 地基** 开始:

1. 项目骨架(config/db/types)
2. LLM 网关 + streaming(一切的地基)
3. 知识库(分块/嵌入/检索 + 模型预下载)
4. 简历解析 + 诊断 pipeline
5. 面试循环(evaluate/decide + SSE 路由)
6. 复盘
7. seed + curl 冒烟测试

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
