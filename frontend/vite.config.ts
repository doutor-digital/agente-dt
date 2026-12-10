import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

// Tailwind v4 não precisa mais de tailwind.config.js — o plugin Vite faz tudo.
// O dev server proxia /api → backend pra evitar CORS em dev.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // `@/` = `src/` (convenção do shadcn/ui, usada só pela Central da IA e pelos componentes copiados do shadcn).
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/docs': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
