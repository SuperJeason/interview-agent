# interview-agent 开发命令(dev 环境跑在 Docker 容器内)
# 依赖:docker compose / node 22

.PHONY: dev up down test models seed logs typecheck

## 全量启动(db + redis + backend,backend 含 npm install + db:push + tsx watch)
dev:
	docker compose up -d

## 只起基础设施(db/redis)
up:
	docker compose up -d db redis

## 停止
down:
	docker compose down

## 跑测试(vitest:mock LLM 单测 + 评估一致性 golden set)
test:
	docker compose run --rm backend npm test

## 预下载嵌入模型(bge-small-zh-v1.5,ONNX → ./data/models)
models:
	docker compose run --rm backend npm run models

## seed:创建 demo 用户 + 示例知识文档
seed:
	docker compose run --rm backend npm run seed

## 类型检查
typecheck:
	docker compose run --rm backend npm run typecheck

## 查看 backend 日志
logs:
	docker compose logs -f backend
