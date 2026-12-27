import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative paths, so the build works under any folder, such as GitHub Pages.
export default defineConfig({ base: './', plugins: [react()] })
