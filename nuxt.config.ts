// https://nuxt.com/docs/api/configuration/nuxt-config
import pkg from './package.json'
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  css: ['~/assets/main.scss'],
  ssr: false,

  runtimeConfig: {
    // Дефолтная строка подключения подставится, если в среде пусто
    mongodb: process.env.MONGODB_URI || '',
    jwtSecret: process.env.JWT_SECRET || '',
    moloFlowGatewayUrl: process.env.MOLOFLOW_GATEWAY_URL || '',
    moloFlowGatewayPublishKey: process.env.MOLOFLOW_GATEWAY_PUBLISH_KEY || process.env.GATEWAY_PUBLISH_KEY || '',
    public: {
      appVersion: pkg.version || '1.0.0'
    }
  },

  nitro: {
    preset: process.env.VERCEL ? undefined : 'node-server',
    plugins: ['~/server/plugins/mongoose.ts'],
    inlineDynamicImports: true,
    experimental: {
      websocket: true
    },
    storage: {
      'ws:clients': { driver: 'memory' }
    }
  },

  vue: {
    compilerOptions: {
      isCustomElement: (tag) => tag === 'webview'
    }
  },

  vite: {
    resolve: {
      dedupe: [
        'prosemirror-view',
        'prosemirror-state',
        'prosemirror-model',
        'prosemirror-transform',
        'prosemirror-tables',
        '@tiptap/core',
        '@tiptap/pm',
        '@tiptap/vue-3',
      ]
    },
    optimizeDeps: {
      include: [
        'prosemirror-view',
        'prosemirror-state',
        'prosemirror-model',
        'prosemirror-transform',
        'prosemirror-tables',
        '@tiptap/core',
        '@tiptap/pm/state',
        '@tiptap/pm/view',
        '@tiptap/vue-3',
        '@tiptap/starter-kit',
        '@tiptap/extension-table',
        '@tiptap/extension-text-style',
        '@tiptap/extension-text-align',
        '@tiptap/extension-image',
        '@tiptap/extension-color',
        '@tiptap/extension-highlight',
        '@tiptap/extension-subscript',
        '@tiptap/extension-superscript',
      ]
    },
    json: {
      stringify: true
    }
  },

  modules: [
    '@pinia/nuxt'
  ]
})