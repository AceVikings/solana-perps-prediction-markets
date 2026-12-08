import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = process.env.COUNTERTAPE_DEV_API ?? 'http://127.0.0.1:4190';
const proxy = {
  '/api': {
    target: backend,
    changeOrigin: true,
    headers: { origin: new URL(backend).origin },
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', proxy },
  preview: { host: '127.0.0.1', proxy },
});
