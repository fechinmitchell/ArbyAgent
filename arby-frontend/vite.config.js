import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative paths, so the build works under any folder.
export default defineConfig({ base: './', plugins: [react()], test: { setupFiles: './test/setup.js' } })
