import type { ToolSet } from 'ai'

import { application } from '@application'
import { assistantDataService } from '@data/services/AssistantService'
import { topicService } from '@data/services/TopicService'
import { modelService } from '@main/data/services/ModelService'
import { providerService } from '@main/data/services/ProviderService'
import type { PromptPreview, PromptPreviewTool } from '@shared/ai/promptPreview'
import { parseUniqueModelId, type UniqueModelId } from '@shared/data/types/model'

import { resolveContextSettings } from '../../../contextBuild/resolveContextSettings'
import { resolveGlobalContextSettings } from '../../../contextBuild/resolveRequestContextSettings'
import { resolveEffectiveEndpoint } from '../../../provider/endpoint'
import type { ToolEntry } from '../../../tools/adapters/aiSdk/types'
import { toPromptPreview } from '../../promptSections'
import { resolveRequestToolsAndPrompt, resolveToolCallLimit } from './buildAgentParams'
import { resolvePromptSettings } from './promptSettings'

/**
 * The system prompt and tools the next turn of a chat topic carries, from the request pipeline's
 * own assembly and without calling the model. Per-turn inputs it cannot know are left out:
 * attachments, composer knowledge-base picks, and models picked with @-mentions.
 */
export async function previewTopicPrompt(topicId: string): Promise<PromptPreview> {
  const topic = topicService.getById(topicId)
  const assistant = topic.assistantId ? assistantDataService.getById(topic.assistantId) : undefined
  const uniqueModelId = (
    assistant ? assistant.modelId : application.get('PreferenceService').get('chat.default_model_id')
  ) as UniqueModelId | null
  if (!uniqueModelId) throw new Error(`No model is configured for topic ${topicId}`)
  const { providerId, modelId } = parseUniqueModelId(uniqueModelId)
  const provider = providerService.getByProviderId(providerId)
  const model = modelService.getByKey(providerId, modelId)

  const contextSettings = resolveContextSettings({
    globals: resolveGlobalContextSettings(),
    assistant: assistant?.settings.contextSettings
  })
  const promptSettings = resolvePromptSettings(assistant?.settings.promptSettings)
  const { tools, deferredEntries, systemSections } = await resolveRequestToolsAndPrompt({
    request: { conversation: { id: topicId, topicId }, assistantId: assistant?.id, uniqueModelId },
    provider,
    model,
    assistant,
    endpointType: resolveEffectiveEndpoint(provider, model).endpointType,
    promptSettings,
    hasFileAttachments: false,
    hasPersistedOutputs: false,
    // A live turn always has its reply row, so offloading depends on the settings alone.
    canOffloadToolOutputs: contextSettings.enabled && promptSettings.fsRead && resolveToolCallLimit(assistant) > 1
  })
  return toPromptPreview(systemSections, listPreviewTools(tools, deferredEntries))
}

function listPreviewTools(tools: ToolSet | undefined, deferredEntries: readonly ToolEntry[]): PromptPreviewTool[] {
  return [
    ...Object.entries(tools ?? {}).map(([name, tool]) => ({ name, description: tool.description ?? '' })),
    ...deferredEntries.map((entry) => ({ name: entry.name, description: entry.description, deferred: true }))
  ]
}
