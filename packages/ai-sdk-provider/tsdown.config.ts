import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'openai-compatible-reranking-model': 'src/openai-compatible-reranking-model.ts',
    reasoningModelTransform: 'src/reasoningModelTransform.ts'
  },
  outDir: 'dist',
  format: ['esm', 'cjs'],
  clean: true,
  dts: true,
  tsconfig: 'tsconfig.json'
})
