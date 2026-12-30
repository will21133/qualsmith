import { defineConfig, mergeConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { onlineConfig } from './online/vite.online.ts';

const online = onlineConfig({
  id: 'qualsmith',
  title: 'Qualsmith online: code interviews and qualitative data, free',
  text: 'Code interviews and focus groups in the browser: Word, PDF and subtitle files, codebook, quotations, coder agreement. Nothing is uploaded. 在线给访谈编码，免费，资料不上传。',
});

export default defineConfig(({ mode }) =>
  mergeConfig(
    {
      root: 'web',
      plugins: [react()],
      build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
      server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5288' } },
    },
    mode === 'online' ? online : {},
  ),
);
