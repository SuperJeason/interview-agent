# ============================================================
# interview-agent 生产镜像(单容器:nginx 托管前端 + node 跑后端)
# 对外只暴露一个端口(容器内 80),由 Caddy 反代
#
# 架构:nginx 直接托管 frontend/dist 静态产物,
#       /api/* 与 /healthz 反代到同容器内 127.0.0.1:3000 的 Hono 服务
# ============================================================

# ---------- 阶段 1:构建前端 ----------
FROM node:22-bookworm-slim AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- 阶段 2:后端依赖(含 tsx 运行器) ----------
FROM node:22-bookworm-slim AS backend-deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------- 阶段 3:运行镜像 ----------
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/SuperJeason/interview-agent"

# nginx + curl(健康检查)
RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx curl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && rm -f /etc/nginx/sites-enabled/default

WORKDIR /app

# 后端源码 + 依赖
COPY --from=backend-deps /app/backend/node_modules ./backend/node_modules
COPY backend/ ./backend/

# 前端产物 → nginx 根目录
COPY --from=frontend-builder /build/frontend/dist ./web

# nginx 配置
COPY deploy/nginx.conf /etc/nginx/conf.d/interview.conf

# 启动脚本
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 80

# 数据卷(嵌入模型缓存 / 导出等)
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
