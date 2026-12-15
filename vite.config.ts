import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileIconTheme } from './build/fileIconTheme';
import { prismRuntime } from './build/prismRuntime';

export default defineConfig({
  plugins: [react(), fileIconTheme(), prismRuntime()],
  test: { include:['src/**/*.test.{ts,tsx,mjs}'] },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 400, rollupOptions: { input: { main: 'index.html', tray: 'tray.html' } } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
});
