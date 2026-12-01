import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import useSWR from 'swr'

import { Badge, Button, Tooltip } from '@cherrystudio/ui'
import { cn } from '@cherrystudio/ui/lib/utils'
import { loggerService } from '@logger'
import { Disclosure, ErrorState, LoadingState } from '@renderer/components/chat/primitives'
import { ipcApi } from '@renderer/ipc'
import { formatErrorMessage } from '@renderer/utils/error'
import type { PromptPreviewNote, PromptPreviewRequest, PromptSectionId } from '@shared/ai/promptPreview'

const logger = loggerService.withContext('PromptPreviewPane')

const SECTION_LABEL_KEYS: Record<PromptSectionId, string> = {
  assistant_prompt: 'chat.prompt_preview.section.assistant_prompt',
  request_system: 'chat.prompt_preview.section.request_system',
  context_skills: 'chat.prompt_preview.section.context_skills',
  deferred_tools: 'chat.prompt_preview.section.deferred_tools',
  current_date: 'chat.prompt_preview.section.current_date',
  workspace_system_prompt: 'chat.prompt_preview.section.workspace_system_prompt',
  instruction_precedence: 'chat.prompt_preview.section.instruction_precedence',
  report_artifacts: 'chat.prompt_preview.section.report_artifacts',
  agent_instructions: 'chat.prompt_preview.section.agent_instructions',
  bootstrap: 'chat.prompt_preview.section.bootstrap',
  memories: 'chat.prompt_preview.section.memories',
  workspace: 'chat.prompt_preview.section.workspace',
  language: 'chat.prompt_preview.section.language',
  identity_snapshot: 'chat.prompt_preview.section.identity_snapshot',
  citations: 'chat.prompt_preview.section.citations',
  mcp_instructions: 'chat.prompt_preview.section.mcp_instructions'
}

const NOTE_KEYS: Record<PromptPreviewNote, string> = {
  claude_code_runtime: 'chat.prompt_preview.note.claude_code_runtime',
  runtime_managed: 'chat.prompt_preview.note.runtime_managed'
}

/** Read-only view of what Cherry adds to the next request; main assembles it on demand without calling a model. */
export function PromptPreviewPane({ request }: { request: PromptPreviewRequest }) {
  const { t } = useTranslation()
  const key = 'topicId' in request ? ['topic', request.topicId] : ['session', request.sessionId]
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    ['ai.prompt.preview', ...key],
    () => ipcApi.request('ai.prompt.preview', request),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
      onError: (cause) => logger.warn('Prompt preview failed', cause)
    }
  )
  const refreshLabel = t('common.refresh')

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-border-subtle border-b px-3 py-1.5">
        <span className="min-w-0 truncate text-muted-foreground text-xs">
          {data ? t('chat.prompt_preview.total', { chars: data.totalChars.toLocaleString() }) : null}
        </span>
        <Tooltip content={refreshLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={refreshLabel}
            disabled={isValidating}
            onClick={() => void mutate()}>
            <RefreshCw className={cn('size-3.5', isValidating && 'motion-safe:animate-spin')} />
          </Button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {error ? <ErrorState title={t('chat.prompt_preview.error')} description={formatErrorMessage(error)} /> : null}
        {!data && isLoading ? <LoadingState label={t('common.loading')} /> : null}
        {data ? (
          <>
            {data.notes.map((note) => (
              <p key={note} className="text-muted-foreground text-xs leading-5">
                {t(NOTE_KEYS[note])}
              </p>
            ))}
            <section className="space-y-1">
              <h3 className="flex items-center gap-1.5 font-medium text-foreground text-xs">
                {t('chat.prompt_preview.sections')}
                <span className="text-muted-foreground">{data.sections.length}</span>
              </h3>
              {data.sections.length === 0 ? (
                <p className="text-muted-foreground text-xs leading-5">{t('chat.prompt_preview.no_sections')}</p>
              ) : (
                data.sections.map((section, index) => (
                  <Disclosure
                    key={`${section.id}:${index}`}
                    title={t(SECTION_LABEL_KEYS[section.id])}
                    description={t('chat.prompt_preview.chars', { chars: section.charCount.toLocaleString() })}>
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words font-mono text-foreground text-xs leading-5">
                      {section.text}
                    </pre>
                  </Disclosure>
                ))
              )}
            </section>
            <section className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-medium text-foreground text-xs">
                {t('chat.prompt_preview.tools')}
                <span className="text-muted-foreground">{data.tools.length}</span>
              </h3>
              {data.tools.length === 0 ? (
                <p className="text-muted-foreground text-xs leading-5">{t('chat.prompt_preview.no_tools')}</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.tools.map((tool) => (
                    <li key={tool.name} className="min-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <code className="truncate font-mono text-foreground text-xs">{tool.name}</code>
                        {tool.deferred ? <Badge variant="outline">{t('chat.prompt_preview.deferred')}</Badge> : null}
                      </div>
                      {tool.description ? (
                        <p className="line-clamp-2 text-muted-foreground text-xs leading-5">{tool.description}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
        <p className="text-muted-foreground text-xs leading-5">{t('chat.prompt_preview.trace_hint')}</p>
      </div>
    </div>
  )
}
