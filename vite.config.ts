import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'favicon.ico',
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png'
        ],
        manifest: {
          id: '/',
          name: 'Sanad Prep BD',
          short_name: 'SanadPrep',
          description:
            'Bangladesh Bar Council Enrollment MCQ exam preparation platform with 60-minute timed mock tests, subject practice, and in-depth result analysis.',
          theme_color: '#102A43',
          background_color: '#F5F7FA',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ]
        },
        workbox: {
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,webmanifest}'],
          globIgnores: ['assets/aistudio/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/api(\/|$)/,
            /^\/health$/,
            /^\/__\//,
            /^\/sw\.js$/,
            /^\/workbox-.*\.js$/,
            /^\/manifest\.webmanifest$/
          ],
          runtimeCaching: [
            // Strictly NEVER cache API requests (questions, exams, results, payments, notices, student/admin data)
            {
              urlPattern: ({ url }) =>
                url.pathname === '/health' || url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
              method: 'GET'
            },
            {
              urlPattern: ({ url }) =>
                url.pathname === '/health' || url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
              method: 'POST'
            },
            {
              urlPattern: ({ url }) =>
                url.pathname === '/health' || url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
              method: 'PUT'
            },
            {
              urlPattern: ({ url }) =>
                url.pathname === '/health' || url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
              method: 'DELETE'
            },
            // Strictly NEVER cache Firebase Auth, Firestore, or Google Identity requests
            {
              urlPattern: /^\/__\/auth\/.*/i,
              handler: 'NetworkOnly',
              method: 'GET'
            },
            {
              urlPattern: /^https:\/\/(identitytoolkit|securetoken|firestore|firebaseinstallations|www|apis)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
              method: 'GET'
            },
            {
              urlPattern: /^https:\/\/(identitytoolkit|securetoken|firestore|firebaseinstallations|www|apis)\.googleapis\.com\/.*/i,
              handler: 'NetworkOnly',
              method: 'POST'
            },
            {
              urlPattern: /^https:\/\/accounts\.google\.com\/.*/i,
              handler: 'NetworkOnly',
              method: 'GET'
            },
            // Safe static Google Fonts caching only
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            }
          ]
        },
        devOptions: {
          enabled: process.env.DISABLE_HMR !== 'true',
          type: 'module',
          navigateFallback: 'index.html'
        }
      })
    ],
    resolve: {
      alias: {
        '@': import.meta.dirname,
      },
    },
    build: {
      chunkSizeWarningLimit: 800,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('firebase')) return 'vendor-firebase';
              if (id.includes('lucide-react')) return 'vendor-icons';
              if (id.includes('react') || id.includes('react-dom')) return 'vendor-react';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
