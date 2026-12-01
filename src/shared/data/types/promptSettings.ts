/**
 * Built-in prompt settings: which Cherry-injected normal-chat prompt blocks and helper tools a
 * request carries. Two layers, like context settings: the global `chat.prompt_settings.*`
 * preferences, overridden per assistant by `assistant.settings.promptSettings`.
 *
 * - `PromptSettingsOverride` — the assistant-level PARTIAL; `undefined` inherits the global.
 * - `EffectivePromptSettings` — the resolved object the request pipeline consumes.
 */
import * as z from 'zod'

export const PromptSettingsOverrideSchema = z.object({
  /** `<citations>` guidance while web search or knowledge-base tools are active. */
  citations: z.boolean().optional(),
  /** `<current-date>` block while web search is active. */
  currentDate: z.boolean().optional(),
  /** "MCP server guidance" built from connected servers' `instructions`. */
  mcpInstructions: z.boolean().optional(),
  /** The `fs_read` tool, and with it offloading oversized tool output to files it reads back. */
  fsRead: z.boolean().optional()
})
export type PromptSettingsOverride = z.infer<typeof PromptSettingsOverrideSchema>
export type EffectivePromptSettings = Required<PromptSettingsOverride>

/** Everything on: the behavior before these blocks became optional. */
export const DEFAULT_PROMPT_SETTINGS: EffectivePromptSettings = {
  citations: true,
  currentDate: true,
  mcpInstructions: true,
  fsRead: true
}
