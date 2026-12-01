import type {
  PromptPreview,
  PromptPreviewNote,
  PromptPreviewTool,
  PromptSection,
  PromptSectionId
} from '@shared/ai/promptPreview'

const PROMPT_SECTION_LABELS: Record<PromptSectionId, string> = {
  assistant_prompt: 'Assistant prompt',
  request_system: 'Caller system prompt',
  context_skills: 'Context skills',
  deferred_tools: 'Deferred tools',
  current_date: 'Current date',
  workspace_system_prompt: 'Workspace system.md',
  instruction_precedence: 'Instruction precedence',
  report_artifacts: 'Reporting deliverables',
  agent_instructions: 'Agent system prompt',
  bootstrap: 'Bootstrap mode',
  memories: 'Memories',
  workspace: 'Current workspace',
  language: 'Reply language',
  identity_snapshot: 'Identity snapshot',
  citations: 'Citations',
  mcp_instructions: 'MCP server instructions'
}

/** Sections for the non-empty entries, in order; empty text means the block is not sent. */
export function toPromptSections(
  entries: ReadonlyArray<readonly [PromptSectionId, string | undefined]>
): PromptSection[] {
  return entries.flatMap(([id, text]) => (text ? [{ id, label: PROMPT_SECTION_LABELS[id], text }] : []))
}

/** The exact system text a section list stands for. */
export function joinPromptSections(sections: readonly PromptSection[]): string {
  return sections.map((section) => section.text).join('\n\n')
}

export function toPromptPreview(
  sections: readonly PromptSection[],
  tools: PromptPreviewTool[],
  notes: PromptPreviewNote[] = []
): PromptPreview {
  const counted = sections.map((section) => ({ ...section, charCount: section.text.length }))
  return { sections: counted, tools, totalChars: counted.reduce((sum, s) => sum + s.charCount, 0), notes }
}
