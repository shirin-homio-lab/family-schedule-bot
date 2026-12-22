import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Приложение раздаётся только по /app (за cookie-гейтом), пути ассетов
  // должны быть абсолютными от этого префикса.
  base: '/app/',
  build: { outDir: 'dist' },
});
