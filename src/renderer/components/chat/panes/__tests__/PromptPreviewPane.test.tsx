import { fireEvent, render, screen } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PromptPreview, PromptPreviewRequest } from '@shared/ai/promptPreview'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('@renderer/ipc', () => ({ ipcApi: { request } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { chars?: string }) => (options?.chars ? `${key}:${options.chars}` : key)
  })
}))

import { PromptPreviewPane } from '../PromptPreviewPane'

const PREVIEW: PromptPreview = {
  sections: [
    { id: 'assistant_prompt', label: 'Assistant prompt', text: 'You are a careful reviewer.', charCount: 27 },
    { id: 'citations', label: 'Citation instructions', text: '<citations>cite [1]</citations>', charCount: 31 }
  ],
  tools: [
    { name: 'web_search', description: 'Search the web' },
    { name: 'fs_read', description: 'Read saved tool output', deferred: true }
  ],
  totalChars: 58,
  notes: ['claude_code_runtime']
}

function renderPane(paneRequest: PromptPreviewRequest = { topicId: 'topic-a' }) {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <PromptPreviewPane request={paneRequest} />
    </SWRConfig>
  )
}

describe('PromptPreviewPane', () => {
  beforeEach(() => {
    request.mockReset()
  })

  it('asks main for the preview of the topic it was opened for', async () => {
    request.mockResolvedValue(PREVIEW)

    renderPane({ topicId: 'topic-a' })

    expect(await screen.findByText('chat.prompt_preview.total:58')).toBeInTheDocument()
    expect(request).toHaveBeenCalledWith('ai.prompt.preview', { topicId: 'topic-a' })
  })

  it('lists every section by its translated label and reveals its exact text on demand', async () => {
    request.mockResolvedValue(PREVIEW)

    renderPane()

    const citations = await screen.findByText('chat.prompt_preview.section.citations')
    expect(screen.getByText('chat.prompt_preview.section.assistant_prompt')).toBeInTheDocument()
    expect(screen.getByText('chat.prompt_preview.chars:31')).toBeInTheDocument()
    expect(screen.queryByText('<citations>cite [1]</citations>')).toBeNull()

    fireEvent.click(citations)

    expect(screen.getByText('<citations>cite [1]</citations>')).toBeInTheDocument()
  })

  it('marks on-demand tools and shows the runtime note', async () => {
    request.mockResolvedValue(PREVIEW)

    renderPane({ sessionId: 'session-a' })

    const deferredTool = (await screen.findByText('fs_read')).closest('li') as HTMLElement
    expect(deferredTool).toHaveTextContent('chat.prompt_preview.deferred')
    expect(screen.getByText('web_search').closest('li')).not.toHaveTextContent('chat.prompt_preview.deferred')
    expect(screen.getByText('chat.prompt_preview.note.claude_code_runtime')).toBeInTheDocument()
  })

  it('says so when Cherry Studio adds nothing', async () => {
    request.mockResolvedValue({ sections: [], tools: [], totalChars: 0, notes: ['runtime_managed'] })

    renderPane({ sessionId: 'session-a' })

    expect(await screen.findByText('chat.prompt_preview.no_sections')).toBeInTheDocument()
    expect(screen.getByText('chat.prompt_preview.no_tools')).toBeInTheDocument()
    expect(screen.getByText('chat.prompt_preview.note.runtime_managed')).toBeInTheDocument()
  })

  it('shows why the preview failed instead of an empty pane', async () => {
    request.mockRejectedValue(new Error('Topic not found'))

    renderPane()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('chat.prompt_preview.error')
    expect(alert).toHaveTextContent('Topic not found')
  })

  it('rebuilds the preview when refreshed', async () => {
    request.mockResolvedValueOnce(PREVIEW).mockResolvedValueOnce({ ...PREVIEW, totalChars: 27 })

    renderPane()
    await screen.findByText('chat.prompt_preview.total:58')

    fireEvent.click(screen.getByRole('button', { name: 'common.refresh' }))

    expect(await screen.findByText('chat.prompt_preview.total:27')).toBeInTheDocument()
  })
})
