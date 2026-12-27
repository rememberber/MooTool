import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { ocrOpenCv } from './scripts/ocr-opencv'

const usesPpOcr = !process.env.TAURI_ENV_TARGET_TRIPLE?.endsWith('-apple-darwin')

export default defineConfig({
  plugins: [
    react(), ocrOpenCv(),
    {
      // Record the actual compile-time OCR branch so a shared frontend cannot
      // accidentally be attached to the wrong native platform.
      name: 'mootool-frontend-variant',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'mootool-frontend-variant.json',
          source: JSON.stringify({ schema: 1, variant: usesPpOcr ? 'desktop' : 'macos' })
        })
      }
    }
  ],
  define: {
    __MOOTOOL_PP_OCR__: usesPpOcr
  },
  worker: { plugins: () => [ocrOpenCv()] },
  assetsInclude: ['**/*.wasm'],
  optimizeDeps: {
    // Both PDF tools load their dependencies after users select files.
    // Late optimization would reload the page and discard the selection.
    include: ['pdf-lib', 'pdfjs-dist/legacy/build/pdf.mjs'],
    exclude: ['prettier-plugin-java', 'web-tree-sitter']
  },
  resolve: {
    alias: {
      string_decoder: 'string_decoder/'
    }
  },
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/target/**']
    }
  },
  build: {
    target: ['es2022', 'chrome105', 'safari13'],
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react'
          if (id.includes('/node_modules/lucide-react/')) return 'vendor-icons'
          if (id.includes('/node_modules/@tauri-apps/')) return 'vendor-tauri'
          // Let Vite split grammars at the shared editor's dynamic imports.
          if (/node_modules\/(?:@codemirror\/lang-|@lezer\/(?!(?:common|highlight|lr)\/))/.test(id)) return
          if (/node_modules\/(?:@codemirror|@lezer|crelt|style-mod|w3c-keyname)\//.test(id)) return 'vendor-editor'
        }
      }
    }
  }
})
