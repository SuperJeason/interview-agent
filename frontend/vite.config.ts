import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: true, // dev 容器经 Caddy 域名访问
    // dev 直连端口时把 /api 代理到后端(容器内走 backend:3000,宿主机走 127.0.0.1:10028)
    proxy: {
      '/api': { target: process.env.VITE_PROXY_TARGET ?? 'http://127.0.0.1:10028', changeOrigin: true },
      '/healthz': { target: process.env.VITE_PROXY_TARGET ?? 'http://127.0.0.1:10028', changeOrigin: true },
    },
  },
})
