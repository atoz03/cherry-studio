import type { Plugin } from 'vite'

/**
 * Fails the build when a chunk reads a binding its target chunk never exports.
 *
 * Rolldown can merge a re-export-only facade chunk into a real one and emit only the
 * facade's exports, so the importer resolves `undefined` at runtime with no build error.
 * That shipped a dead OpenAI provider in 2.0.6.
 *
 * Chunks are scanned in `renderChunk`, before minification mangles the bindings and joins the
 * declarations these patterns read. File names there still carry hash placeholders, on both
 * sides of each `require`.
 */
export function chunkExportGuardPlugin(): Plugin {
  const REQUIRE_RE = /^const ([A-Za-z0-9_$]+) = require\((["'])\.\/([^"']+)\2\);$/gm
  const MEMBER_RE = /([A-Za-z0-9_$]+)\.([A-Za-z0-9_$]+)/g
  const EXPORT_RE = /(?:exports\.([A-Za-z0-9_$]+)\s*=|Object\.defineProperty\(exports,\s*(["'])([^"']+)\2)/g

  const exportsOf = new Map<string, Set<string>>()
  const readsOf = new Map<string, Array<{ dep: string; member: string }>>()

  return {
    name: 'cherry-chunk-export-guard',
    renderStart() {
      exportsOf.clear()
      readsOf.clear()
    },
    renderChunk(code, chunk) {
      const names = new Set<string>()
      for (const [, assigned, , defined] of code.matchAll(EXPORT_RE)) names.add(assigned ?? defined)
      exportsOf.set(chunk.fileName, names)

      const deps = new Map<string, string>()
      for (const [, local, , dep] of code.matchAll(REQUIRE_RE)) deps.set(local, dep)
      const reads: Array<{ dep: string; member: string }> = []
      for (const [, local, member] of code.matchAll(MEMBER_RE)) {
        const dep = deps.get(local)
        if (dep) reads.push({ dep, member })
      }
      readsOf.set(chunk.fileName, reads)
      return null
    },
    generateBundle() {
      const broken = new Set<string>()
      for (const [fileName, reads] of readsOf) {
        for (const { dep, member } of reads) {
          if (!exportsOf.get(dep)?.has(member)) {
            broken.add(`${fileName} reads "${member}" from ${dep}, which does not export it`)
          }
        }
      }

      if (broken.size > 0) {
        this.error(`Broken cross-chunk imports:\n  ${[...broken].join('\n  ')}`)
      }
    }
  }
}
