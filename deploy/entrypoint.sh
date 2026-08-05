#!/usr/bin/env bash
# 单容器启动:先起后端(node/tsx),再起 nginx(前台,保持容器存活)
set -euo pipefail

echo "[entrypoint] starting backend (PORT=3000, NODE_ENV=${NODE_ENV:-production}) ..."
cd /app/backend

# 生产环境也执行 schema 同步(幂等);失败不阻断启动(可能无网络/无迁移需求)
if [ "${RUN_DB_MIGRATE:-1}" = "1" ]; then
  echo "[entrypoint] running db:init + db:push ..."
  npm run db:init || echo "[entrypoint] ⚠️ db:init 失败(忽略)"
  npm run db:push || echo "[entrypoint] ⚠️ db:push 失败(忽略)"
fi

# 后端后台运行
node_modules/.bin/tsx src/index.ts &
BACKEND_PID=$!
echo "[entrypoint] backend pid=${BACKEND_PID}"

# 等后端就绪(最多 30s)
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    echo "[entrypoint] backend healthy after ${i}s"
    break
  fi
  sleep 2
  if [ $i -eq 15 ]; then
    echo "[entrypoint] ⚠️ backend 未在 30s 内就绪,仍启动 nginx(容器健康检查会告警)"
  fi
done

echo "[entrypoint] starting nginx (foreground) ..."
exec nginx -g 'daemon off;'
