import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Serviceportal-Oberfläche. In der Entwicklung leitet Vite /api an das Portal-Backend weiter (Standard
 * http://127.0.0.1:3100, änderbar über PORTAL_API). Im Betrieb liefert der Reverse-Proxy (Caddy) die gebaute Oberfläche
 * und /api an das Backend aus — dieselbe Adresse, kein CORS.
 */
const api = process.env['PORTAL_API'] ?? 'http://127.0.0.1:3100'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server:  { proxy: { '/api': { target: api, changeOrigin: true } } },
  preview: { port: 5190, proxy: { '/api': { target: api, changeOrigin: true } } },
})
