/**
 * Labeled system-prompt sections and the Prompt Preview payload.
 *
 * Both prompt builders (normal chat's `assembleSystemPromptSections`, the Agent runtime's
 * `buildAgentRuntimePrompt`) emit these sections and join them for the real request, so the
 * preview shows exactly the blocks a request carries. The renderer translates `id`; `label` is
 * the English name for logs and tests.
 */

export type PromptSectionId =
  // normal chat
  | 'assistant_prompt'
  | 'request_system'
  | 'context_skills'
  | 'deferred_tools'
  | 'current_date'
  // agent runtime
  | 'workspace_system_prompt'
  | 'instruction_precedence'
  | 'report_artifacts'
  | 'agent_instructions'
  | 'bootstrap'
  | 'memories'
  | 'workspace'
  | 'language'
  | 'identity_snapshot'
  // both
  | 'citations'
  | 'mcp_instructions'

export interface PromptSection {
  id: PromptSectionId
  label: string
  text: string
}

export interface PromptPreviewSection extends PromptSection {
  charCount: number
}

export interface PromptPreviewTool {
  name: string
  description: string
  /** Listed behind `tool_search` instead of sent as a definition up front. */
  deferred?: boolean
}

/**
 * Parts of the real request the preview cannot show:
 * - `claude_code_runtime` — Claude Code adds its own instructions and built-in tool definitions.
 * - `runtime_managed` — the runtime (pi) owns its whole prompt; Cherry injects nothing.
 */
export type PromptPreviewNote = 'claude_code_runtime' | 'runtime_managed'

/** A chat topic's next turn, or an Agent session's next turn. */
export type PromptPreviewRequest = { topicId: string } | { sessionId: string }

export interface PromptPreview {
  sections: PromptPreviewSection[]
  tools: PromptPreviewTool[]
  /** Sum of the sections' character counts. */
  totalChars: number
  notes: PromptPreviewNote[]
}
