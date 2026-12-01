import { application } from '@application'
import { mcpServerService } from '@data/services/McpServerService'
import { agentDataDirectoryPath } from '@main/ai/agents/agentDataDirectory'
import { resolveAgentCapabilities, resolveMountedMcpServers } from '@main/ai/agents/builtin/builtinAgentCapabilities'
import { PromptBuilder } from '@main/ai/agents/prompt'
import { resolveLinkedNotifyChannel } from '@main/ai/runtime/agentMcpServers'
import { listBuiltinToolPolicies, toMcpRuntimeName } from '@main/ai/toolApproval/builtinToolPolicy'
import { resolveDisallowedTools } from '@main/ai/tools/adapters/claudeCode/toolConditions'
import { resolveKnowledgeBaseScope } from '@main/ai/utils/knowledgeScope'
import { CLAUDE_KNOWLEDGE_TOOL_NAMES, CLAUDE_TOOL_DEFS } from '@shared/ai/claudecode/toolRegistry'
import type { PromptPreview, PromptPreviewTool } from '@shared/ai/promptPreview'
import type { AgentEntity } from '@shared/data/api/schemas/agents'
import type { AgentSessionEntity } from '@shared/data/api/schemas/agentSessions'

import { toPromptPreview, toPromptSections } from '../promptSections'
import { buildClaudeCodePrompt, isToolDisallowed } from './settingsBuilder'

/**
 * What Cherry adds to the next turn of a Claude Code session: the same prompt the connection
 * builds, plus the identity snapshot its turn hooks deliver. Read-only — nothing is provisioned,
 * started, or connected, so a never-run built-in Agent may show bootstrap guidance it would skip.
 */
export async function previewClaudeCodeSessionPrompt(
  session: AgentSessionEntity,
  agent: AgentEntity
): Promise<PromptPreview> {
  const cwd = session.workspace.path
  const agentDataPath = agentDataDirectoryPath(application.getPath('feature.agents.data'), agent.id)
  const disallowedTools = resolveDisallowedTools({ disabledTools: agent.disabledTools }, { cwd })
  const knowledgeBaseIds = resolveKnowledgeBaseScope(agent.knowledgeBaseIds, undefined)
  const prompt = await buildClaudeCodePrompt(agent, cwd, agentDataPath, knowledgeBaseIds, disallowedTools)
  const identitySnapshot =
    agent.configuration?.identity_injection_enabled !== false
      ? await new PromptBuilder().buildMemoriesSection(agentDataPath)
      : undefined
  const sections = [
    ...toPromptSections([['workspace_system_prompt', prompt.base.kind === 'custom' ? prompt.base.content : undefined]]),
    ...prompt.sections,
    ...toPromptSections([['identity_snapshot', identitySnapshot]])
  ]

  const preferences = application.get('PreferenceService')
  const mountedServers = resolveMountedMcpServers(agent, {
    browserEnabled: preferences.get('app.browser.agent_control.enabled'),
    computerUseEnabled: preferences.get('app.computer_use.agent_control.enabled'),
    channelLinked: resolveLinkedNotifyChannel(session.id, agent.id) !== null
  })
  const hasKnowledgeScope = resolveAgentCapabilities(agent).allKnowledgeBases || knowledgeBaseIds.length > 0
  return toPromptPreview(
    sections,
    listCherryControlledTools(agent, mountedServers, disallowedTools, hasKnowledgeScope),
    ['claude_code_runtime']
  )
}

/** Tools Cherry decides on: user-toggleable runtime tools, Cherry's MCP servers, the Agent's MCP servers. */
function listCherryControlledTools(
  agent: AgentEntity,
  mountedServers: ReadonlySet<string>,
  disallowedTools: readonly string[],
  hasKnowledgeScope: boolean
): PromptPreviewTool[] {
  const tools = new Map<string, PromptPreviewTool>()
  const add = (name: string, description: string) => {
    if (tools.has(name) || isToolDisallowed(name, disallowedTools)) return
    // cherry-tools registers the kb_* tools only while a knowledge base is in scope.
    if (!hasKnowledgeScope && CLAUDE_KNOWLEDGE_TOOL_NAMES.has(name)) return
    tools.set(name, { name, description })
  }

  for (const def of CLAUDE_TOOL_DEFS) {
    if (def.exposure !== 'user' && !def.mcpServer) continue
    if (def.exposure === 'disabled' || (def.mcpServer && !mountedServers.has(def.mcpServer))) continue
    add(def.name, def.description)
  }
  for (const policy of listBuiltinToolPolicies({ mountedServers })) add(toMcpRuntimeName(policy), '')

  const catalog = application.get('McpCatalogService')
  for (const mcpId of agent.mcps ?? []) {
    const server = mcpServerService.findByIdOrName(mcpId)
    // Only an already-listed server: listing a cold one would start it.
    if (!server || !catalog.hasToolsSnapshot(server.id)) continue
    for (const tool of catalog.listTools(server.id)) add(`mcp__${mcpId}__${tool.name}`, tool.description ?? '')
  }
  return [...tools.values()]
}
