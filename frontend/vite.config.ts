import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { createRequire } from "module";
import { VitePWA } from 'vite-plugin-pwa';

const require = createRequire(import.meta.url);

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const plugins = [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'robots.txt', 'apple-touch-icon.png', 'playstore-icon-512x512.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
      manifest: {
        name: 'SmartFit AI - Training Hub',
        short_name: 'SmartFit AI',
        description: 'AI-Powered Personal Training & Smart Fitness Hub',
        theme_color: '#060809',
        background_color: '#060809',
        display: 'standalone',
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
          },
          {
            src: '/apple-touch-icon.png',
            sizes: '1024x1024',
            type: 'image/png',
            purpose: 'any'
          }
        ]
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 3000000, // Limit to 3MB per file
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'], // Exclude MP4 files from startup pre-cache
        importScripts: ['/sw-push-handler.js'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/images\.unsplash\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'unsplash-images',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 Days
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      },
      devOptions: {
        enabled: false // Disable service worker in dev mode to speed up local loads/reloads
      }
    })
  ];

  // Only include lovable-tagger in development mode
  if (mode === "development") {
    try {
      const { componentTagger } = require("lovable-tagger");
      plugins.push(componentTagger());
    } catch (e) {
      // Silently ignore if lovable-tagger is not available
    }
  }

  return {
    server: {
      host: "::",
      port: 8080,
    },
    plugins,
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
        "long": path.resolve(__dirname, "./node_modules/long/dist/long.js"),
        "@mediapipe/pose": path.resolve(__dirname, "./src/lib/mediapipe-pose.ts"),
      },
    },
    optimizeDeps: {
      include: [
        "long",
        "seedrandom",
        "@tensorflow/tfjs",
        "@tensorflow-models/pose-detection",
      ],
      exclude: [
        "@mediapipe/pose",
        "@tensorflow/tfjs-backend-webgpu",
      ],
    },
    build: {
      chunkSizeWarningLimit: 1000,
      commonjsOptions: {
        include: [/long/, /protobufjs/, /node_modules/],
      },
    },
  };
});
