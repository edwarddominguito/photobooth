import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { windowsPrint } from './print/windows-print.js'

export default defineConfig({
  plugins: [react(), tailwindcss(), windowsPrint()],
  base: './',
  server: { strictPort: true, port: 5173 },
})
