import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// GitHub Pages project site: https://pabitra-senpai.github.io/omnivoice-studio/
export default defineConfig({
  base: '/omnivoice-studio/',
  plugins: [react()],
  build: {
    target: 'es2020',
    cssCodeSplit: false,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
