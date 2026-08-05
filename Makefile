# interview-agent 常用命令(实施 M1 后生效)
# 依赖:docker compose / node 22 / npm

.PHONY: dev test models up down logs

## 启动 backend(开发模式)
dev:
	cd backend && npm run dev

## 跑测试(vitest:mock LLM 单测 + 评估一致性 golden set)
test:
	cd backend && npm test

## 预下载嵌入模型(bge-small-zh-v1.5,ONNX)
models:
	cd backend && npm run models

## docker compose 启动依赖(db pgvector + redis)
up:
	docker compose up -d

## 停止依赖
down:
	docker compose down

## 查看 backend 日志
logs:
	docker compose logs -f backend
