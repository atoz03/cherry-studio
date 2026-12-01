/**
 * Contract for the main-build chunk guard: reading a member the target chunk never
 * exports must fail the build, and both real export forms rolldown emits must pass.
 *
 * CI does not run `electron-vite build`, so without this the guard's regexes can rot
 * against a rolldown output change and every check still goes green.
 */
import { describe, expect, it } from 'vitest'

import { chunkExportGuardPlugin } from '../checkChunkExports'

const FACADE = `const require_target = require("./target.js");
exports.createOpenAI = require_target.createOpenAI;`

/** What rolldown emitted for the merged facade chunk: only an unrelated `default`. */
const TARGET_WITHOUT_EXPORT = `const require_main = require("./main.js");
Object.defineProperty(exports, "default", {
	enumerable: true,
	get: function() {
		return require_main.require_token_util();
	}
});`

/** Feeds each chunk through `renderChunk`, as rolldown does before minifying, then closes the bundle. */
const run = (bundle: Record<string, string>) => {
  const plugin = chunkExportGuardPlugin()
  const context = {
    error: (message: string): never => {
      throw new Error(message)
    }
  }
  ;(plugin.renderStart as () => void).call(context)
  const renderChunk = plugin.renderChunk as (code: string, chunk: { fileName: string }) => null
  for (const [fileName, code] of Object.entries(bundle)) renderChunk.call(context, code, { fileName })
  ;(plugin.generateBundle as () => void).call(context)
}

describe('chunkExportGuardPlugin', () => {
  it('fails when a chunk reads a member its target never exports', () => {
    expect(() => run({ 'facade.js': FACADE, 'target.js': TARGET_WITHOUT_EXPORT })).toThrow(
      'facade.js reads "createOpenAI" from target.js, which does not export it'
    )
  })

  it('passes when the target assigns the member onto exports', () => {
    expect(() =>
      run({ 'facade.js': FACADE, 'target.js': 'function createOpenAI() {}\nexports.createOpenAI = createOpenAI;' })
    ).not.toThrow()
  })

  it('reads the single quotes and hash placeholders of unminified rolldown output', () => {
    const facade = `const require_target = require('./target-!~{000}~.js');
exports.createOpenAI = require_target.createOpenAI;`

    expect(() => run({ 'facade.js': facade, 'target-!~{000}~.js': 'exports.other = other;' })).toThrow(
      'facade.js reads "createOpenAI" from target-!~{000}~.js, which does not export it'
    )
    expect(() =>
      run({
        'facade.js': facade,
        'target-!~{000}~.js': "Object.defineProperty(exports, 'createOpenAI', { get: function() { return null; } });"
      })
    ).not.toThrow()
  })

  it('passes when the target defines the member as an exports getter', () => {
    expect(() =>
      run({
        'facade.js': FACADE,
        'target.js': 'Object.defineProperty(exports, "createOpenAI", { get: function() { return null; } });'
      })
    ).not.toThrow()
  })
})
