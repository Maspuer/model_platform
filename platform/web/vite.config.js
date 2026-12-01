import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: __dirname,
  publicDir: path.join(__dirname, 'public'),
  base: '/',
  build: {
    outDir: path.resolve(__dirname, '..', 'dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  server: {
    host: true,
    port: Number(process.env.WEB_PORT || 5173),
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true },
      '/tiles': { target: 'http://127.0.0.1:3000', changeOrigin: true },
    },
  },
});
