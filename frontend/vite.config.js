import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwind from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    vue(),
    tailwind(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webp,ico}'],
        navigateFallbackDenylist: [/^\/api(?:\/|$)/],
      },
      manifest: {
        name: 'Gelato POS',
        short_name: 'Gelato POS',
        lang: 'es-CO',
        description: 'Punto de venta local para heladerías',
        theme_color: '#fdf8fb',
        background_color: '#f8fafc',
        display: 'standalone',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
    }),
  ],
  server: { proxy: { '/api': 'http://127.0.0.1:' + (process.env.GELATO_PORT || 3001) } },
})
