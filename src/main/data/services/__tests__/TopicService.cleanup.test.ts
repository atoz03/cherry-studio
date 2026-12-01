// Load the sibling so it self-registers in the data-service registry (prod loads it via its DataApi handler).
import '@data/services/MessageService'
import { setupTestDatabase, withRoot } from '@test-helpers/db'
import { describe, expect, it, vi } from 'vitest'

import { fileEntryTable } from '@data/db/schemas/file'
import { chatMessageFileRefTable } from '@data/db/schemas/fileRelations'
import { messageTable } from '@data/db/schemas/message'
import { pinTable } from '@data/db/schemas/pin'
import { topicTable } from '@data/db/schemas/topic'
import { topicService } from '@data/services/TopicService'

vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: vi.fn() }))

import type { FileEntryId } from '@shared/data/types/file'

const NOW = Date.UTC(2026, 10, 30)
const DAY = 24 * 60 * 60 * 1000
const FILE_ID = '019606a0-0000-7000-8000-00000000fc01' as FileEntryId

type Turn = { role: 'user' | 'assistant'; text: string; status?: 'success' | 'error' }

describe('TopicService.listCleanupCandidates', () => {
  const dbh = setupTestDatabase()

  async function seedTopic(
    id: string,
    turns: Turn[],
    options: { name?: string; lastActivityAt?: number; deletedAt?: number } = {}
  ) {
    await dbh.db.insert(topicTable).values({
      id,
      name: options.name ?? id,
      orderKey: id,
      lastActivityAt: options.lastActivityAt ?? NOW - DAY,
      deletedAt: options.deletedAt
    })
    // A linear conversation: each turn answers the previous one.
    await dbh.db.insert(messageTable).values(
      withRoot(
        id,
        turns.map((turn, index) => ({
          id: `${id}-m${index}`,
          topicId: id,
          parentId: index === 0 ? null : `${id}-m${index - 1}`,
          role: turn.role,
          data: { parts: [{ type: 'text' as const, text: turn.text }] },
          status: turn.status ?? 'success',
          createdAt: NOW - DAY + index,
          updatedAt: NOW - DAY + index
        }))
      )
    )
  }

  function reasonsById() {
    return Object.fromEntries(
      topicService.listCleanupCandidates(NOW).candidates.map((item) => [item.topicId, item.reasons])
    )
  }

  const longPrompt = 'Summarize the attached quarterly sales report for the board'
  const longAnswer = 'Revenue grew twelve percent while churn fell to a record low this quarter.'

  it('classifies every reason and leaves real conversations alone', async () => {
    await seedTopic('empty', [])
    await seedTopic('no-reply', [{ role: 'user', text: 'Translate the onboarding guide into German' }])
    await seedTopic('error-only', [
      { role: 'user', text: 'Generate a logo concept for the new product' },
      { role: 'assistant', text: '', status: 'error' }
    ])
    await seedTopic('trivial', [
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'Hello there!' }
    ])
    await seedTopic('real', [
      { role: 'user', text: 'How do I rotate an API key?' },
      { role: 'assistant', text: longAnswer }
    ])
    await seedTopic(
      'stale',
      [
        { role: 'user', text: 'Plan the spring offsite agenda' },
        { role: 'assistant', text: longAnswer }
      ],
      { lastActivityAt: NOW - 200 * DAY }
    )

    expect(reasonsById()).toEqual({
      empty: ['empty'],
      'no-reply': ['no_reply'],
      'error-only': ['error_only'],
      trivial: ['trivial'],
      stale: ['stale']
    })
  })

  it('flags older duplicates and keeps the most recently active copy', async () => {
    await seedTopic(
      'title-new',
      [
        { role: 'user', text: longPrompt },
        { role: 'assistant', text: longAnswer }
      ],
      {
        name: 'Weekly report',
        lastActivityAt: NOW - DAY
      }
    )
    await seedTopic(
      'title-old',
      [
        { role: 'user', text: 'Draft the weekly status email' },
        { role: 'assistant', text: longAnswer }
      ],
      {
        name: '  weekly REPORT ',
        lastActivityAt: NOW - 2 * DAY
      }
    )
    await seedTopic(
      'prompt-old',
      [
        { role: 'user', text: longPrompt },
        { role: 'assistant', text: longAnswer }
      ],
      {
        lastActivityAt: NOW - 3 * DAY
      }
    )

    expect(reasonsById()).toEqual({
      'title-old': ['duplicate_title'],
      'prompt-old': ['duplicate_prompt']
    })
  })

  it('never lists pinned or archived topics, and treats attachments as real content', async () => {
    await seedTopic('pinned-empty', [])
    await dbh.db.insert(pinTable).values({ entityType: 'topic', entityId: 'pinned-empty', orderKey: 'a0' })
    await seedTopic('archived-empty', [], { deletedAt: NOW - DAY })
    await seedTopic('short-with-file', [
      { role: 'user', text: 'see file' },
      { role: 'assistant', text: 'Got it.' }
    ])
    await dbh.db.insert(fileEntryTable).values({
      id: FILE_ID,
      origin: 'internal',
      name: 'contract',
      ext: 'pdf',
      size: 1,
      createdAt: 1,
      updatedAt: 1
    })
    await dbh.db.insert(chatMessageFileRefTable).values({
      id: '44444444-4444-4444-8444-123456789abc',
      fileEntryId: FILE_ID,
      sourceId: 'short-with-file-m0',
      role: 'attachment',
      createdAt: 1,
      updatedAt: 1
    })

    expect(reasonsById()).toEqual({})
  })

  it('keeps a pinned topic as the surviving copy of a duplicate title', async () => {
    await seedTopic(
      'pinned-old',
      [
        { role: 'user', text: longPrompt },
        { role: 'assistant', text: longAnswer }
      ],
      {
        name: 'Roadmap',
        lastActivityAt: NOW - 5 * DAY
      }
    )
    await dbh.db.insert(pinTable).values({ entityType: 'topic', entityId: 'pinned-old', orderKey: 'a0' })
    await seedTopic(
      'unpinned-new',
      [
        { role: 'user', text: 'Outline next year roadmap themes' },
        { role: 'assistant', text: longAnswer }
      ],
      {
        name: 'Roadmap',
        lastActivityAt: NOW - DAY
      }
    )

    expect(reasonsById()).toEqual({ 'unpinned-new': ['duplicate_title'] })
  })
})
