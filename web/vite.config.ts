import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // dev only: forward API calls, webhook URLs and short links to the Rust server (cargo run)
  server: { proxy: { '/api': 'http://localhost:3000', '/h/': 'http://localhost:3000', '/go/': 'http://localhost:3000' } },
  // React and GSAP in files of their own: they change far less often than the app, so browsers keep them across
  // deploys. (Each tool's page is already its own file, loaded when it's opened.)
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'gsap', test: /node_modules[\\/]gsap[\\/]/ },
          ],
        },
      },
    },
  },
})
