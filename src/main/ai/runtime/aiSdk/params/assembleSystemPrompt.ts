/**
 * TODO：distinguish static and dynamic system prompt and xml-based user prompt
 */

import type { ToolSet } from 'ai'

import { type ContextSkill, formatContextSkillsPrompt } from '@main/ai/skills/contextSkillsPrompt'
import { replacePromptVariables } from '@main/utils/prompt'
import type { PromptSection } from '@shared/ai/promptPreview'
import type { Assistant } from '@shared/data/types/assistant'
import type { Model } from '@shared/data/types/model'
import { DEFAULT_PROMPT_SETTINGS, type EffectivePromptSettings } from '@shared/data/types/promptSettings'

import { TOOL_SEARCH_TOOL_NAME } from '../../../tools/adapters/aiSdk/meta/toolSearch'
import type { ToolEntry } from '../../../tools/adapters/aiSdk/types'
import { toPromptSections } from '../../promptSections'
import { CITATIONS_SYSTEM_PROMPT } from '../prompts/citations'
import { getDeferredToolsSystemPrompt } from '../prompts/deferredTools'

export interface AssembleSystemPromptInput {
  assistant?: Assistant
  model: Model
  /** Final tool set going to the model — checked for `tool_search` membership. */
  tools?: ToolSet
  /** Entries hidden behind `tool_search`. Used to build the namespace inventory. */
  deferredEntries?: readonly ToolEntry[]
  /** True only when a selected first-party lookup tool with the citation-id contract remains available. */
  hasCitableTools?: boolean
  /** Add a volatile local-date anchor when this request can execute web search. */
  webSearchEnabled?: boolean
  mcpInstructions?: string
  /** Fork: skills kept in context for this conversation, in selection order. */
  contextSkills?: readonly ContextSkill[]
  /** Built-in blocks the user left on; omitted = all on. */
  promptSettings?: Pick<EffectivePromptSettings, 'citations' | 'currentDate'>
  /** Injectable clock for deterministic tests. */
  now?: Date
}

/** The normal-chat system prompt as labeled sections in send order; the request joins them with blank lines. */
export async function assembleSystemPromptSections(input: AssembleSystemPromptInput): Promise<PromptSection[]> {
  const {
    assistant,
    model,
    tools,
    deferredEntries,
    hasCitableTools = false,
    webSearchEnabled = false,
    promptSettings = DEFAULT_PROMPT_SETTINGS
  } = input

  // `anthropic-cache` checks the original assistant prompt for volatile time variables before caching.
  const assistantPrompt = assistant?.prompt ? await replacePromptVariables(assistant.prompt, model.name) : undefined

  // No persisted-output section here: that protocol is taught in-band — the
  // marker itself carries the retrieval line (getVFSOffloadReminder) and the
  // fs_read tool description carries the paging + coverage contract — so
  // conversations that never truncate pay nothing for it.
  return toPromptSections([
    ['assistant_prompt', assistantPrompt],
    ['context_skills', formatContextSkillsPrompt(input.contextSkills ?? [])],
    [
      'deferred_tools',
      tools && TOOL_SEARCH_TOOL_NAME in tools ? getDeferredToolsSystemPrompt(deferredEntries) : undefined
    ],
    ['citations', hasCitableTools && promptSettings.citations ? CITATIONS_SYSTEM_PROMPT : undefined],
    [
      'current_date',
      webSearchEnabled && promptSettings.currentDate ? buildWebSearchDateContext(input.now ?? new Date()) : undefined
    ],
    ['mcp_instructions', input.mcpInstructions]
  ])
}

export function buildWebSearchDateContext(now: Date): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `<current-date>${year}-${month}-${day}</current-date>\nInterpret relative dates such as today, this month, and the last 30 days from this date. Do not substitute dates remembered from training or earlier conversation turns.`
}
