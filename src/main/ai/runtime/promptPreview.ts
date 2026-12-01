import { agentService } from '@data/services/AgentService'
import { agentSessionService } from '@data/services/AgentSessionService'
import type { PromptPreview, PromptPreviewRequest } from '@shared/ai/promptPreview'

import { previewTopicPrompt } from './aiSdk'
import { loadClaudeCodePromptPreview } from './claudeCode'
import { toPromptPreview } from './promptSections'

/** The Prompt Preview of a chat topic or an Agent session; assembles, never calls a model. */
export async function previewPrompt(request: PromptPreviewRequest): Promise<PromptPreview> {
  if ('topicId' in request) return previewTopicPrompt(request.topicId)

  const session = agentSessionService.getById(request.sessionId)
  const agent = session.agentId ? agentService.getAgent(session.agentId) : null
  if (!agent) throw new Error(`Agent session ${request.sessionId} has no Agent`)
  // pi builds its whole prompt itself; Cherry adds nothing to preview.
  if (agent.type !== 'claude-code') return toPromptPreview([], [], ['runtime_managed'])
  const { previewClaudeCodeSessionPrompt } = await loadClaudeCodePromptPreview()
  return previewClaudeCodeSessionPrompt(session, agent)
}
