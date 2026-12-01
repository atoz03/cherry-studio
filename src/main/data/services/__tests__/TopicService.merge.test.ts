// Load the sibling so it self-registers in the data-service registry (prod loads it via its DataApi handler).
import '@data/services/MessageService'
import { setupTestDatabase, withRoot } from '@test-helpers/db'
import { eq, isNull } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { assistantTable } from '@data/db/schemas/assistant'
import { fileEntryTable } from '@data/db/schemas/file'
import { chatMessageFileRefTable } from '@data/db/schemas/fileRelations'
import { messageTable } from '@data/db/schemas/message'
import { pinTable } from '@data/db/schemas/pin'
import { topicTable } from '@data/db/schemas/topic'
import { userModelTable } from '@data/db/schemas/userModel'
import { userProviderTable } from '@data/db/schemas/userProvider'
import { messageService } from '@data/services/MessageService'
import { topicService } from '@data/services/TopicService'

vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: vi.fn() }))

import { ErrorCode } from '@shared/data/api/errors'
import { DEFAULT_ASSISTANT_SETTINGS } from '@shared/data/types/assistant'
import type { FileEntryId } from '@shared/data/types/file'
import type { MessageData } from '@shared/data/types/message'
import { createUniqueModelId } from '@shared/data/types/model'

type MessageSeed = typeof messageTable.$inferInsert

const MODEL_ID = createUniqueModelId('provider-a', 'model-a')
const FILE_ID = '019606a0-0000-7000-8000-00000000fb01' as FileEntryId

function text(value: string): MessageData {
  return { parts: [{ type: 'text', text: value }] }
}

function message(
  topicId: string,
  id: string,
  parentId: string | null,
  role: 'user' | 'assistant',
  createdAt: number,
  extra: Partial<MessageSeed> = {}
): MessageSeed {
  return {
    id,
    topicId,
    parentId,
    role,
    data: text(id),
    status: 'success',
    siblingsGroupId: 0,
    createdAt,
    updatedAt: createdAt,
    ...extra
  }
}

function activePathIds(topicId: string): string[] {
  const { activeNodeId } = topicService.getById(topicId)
  return activeNodeId ? messageService.getPathToNode(activeNodeId).map((row) => row.id) : []
}

describe('TopicService.merge', () => {
  const dbh = setupTestDatabase()

  function messageRow(id: string) {
    return dbh.db.select().from(messageTable).where(eq(messageTable.id, id)).get()
  }

  beforeEach(async () => {
    await dbh.db.insert(userProviderTable).values({ providerId: 'provider-a', name: 'Provider A', orderKey: 'a0' })
    await dbh.db.insert(userModelTable).values({
      id: MODEL_ID,
      providerId: 'provider-a',
      modelId: 'model-a',
      presetModelId: 'model-a',
      name: 'Model A',
      isEnabled: true,
      isHidden: false,
      orderKey: 'a0'
    })
    await dbh.db.insert(assistantTable).values([
      { id: 'asst-a', name: 'Planner', emoji: '🧭', settings: DEFAULT_ASSISTANT_SETTINGS, orderKey: 'a0' },
      { id: 'asst-b', name: 'Writer', emoji: '✍️', settings: DEFAULT_ASSISTANT_SETTINGS, orderKey: 'a1' }
    ])
    await dbh.db.insert(topicTable).values([
      {
        id: 'topic-a',
        name: 'Topic A',
        assistantId: 'asst-a',
        activeNodeId: 'a2',
        orderKey: 'a0',
        lastActivityAt: 400,
        createdAt: 300
      },
      {
        id: 'topic-b',
        name: 'Topic B',
        assistantId: 'asst-b',
        activeNodeId: 'b2',
        orderKey: 'a1',
        lastActivityAt: 900,
        createdAt: 100
      }
    ])
    await dbh.db.insert(messageTable).values([
      ...withRoot('topic-a', [
        message('topic-a', 'a1', null, 'user', 300),
        // A two-model reply group: the side reply must survive the merge.
        message('topic-a', 'a2', 'a1', 'assistant', 310, { siblingsGroupId: 1, modelId: MODEL_ID }),
        message('topic-a', 'a2x', 'a1', 'assistant', 311, { siblingsGroupId: 1, modelId: MODEL_ID })
      ]),
      ...withRoot('topic-b', [
        message('topic-b', 'b1', null, 'user', 100),
        message('topic-b', 'b2', 'b1', 'assistant', 110, {
          modelId: MODEL_ID,
          stats: { contextTokens: 42 },
          compactionSummary: 'summary of topic b'
        }),
        message('topic-b', 'b2-branch', 'b1', 'assistant', 120, { modelId: MODEL_ID })
      ])
    ])
    await dbh.db.insert(fileEntryTable).values({
      id: FILE_ID,
      origin: 'internal',
      name: 'merge-attachment',
      ext: 'txt',
      size: 1,
      createdAt: 1,
      updatedAt: 1
    })
    await dbh.db.insert(chatMessageFileRefTable).values({
      id: '33333333-3333-4333-8333-123456789abc',
      fileEntryId: FILE_ID,
      sourceId: 'b2',
      role: 'attachment',
      createdAt: 1,
      updatedAt: 1
    })
  })

  it('chains conversations chronologically behind a divider and removes the source topic', () => {
    const result = topicService.merge({
      targetId: 'topic-a',
      sourceIds: ['topic-b'],
      order: 'chronological',
      divider: true
    })

    expect(result.mergedIds).toEqual(['topic-b'])
    expect(result.topic).toMatchObject({ id: 'topic-a', name: 'Topic A', assistantId: 'asst-a', activeNodeId: 'a2' })
    expect(result.topic.lastActivityAt).toBe(new Date(900).toISOString())

    // Topic B started first, so its turns open the merged conversation and A's follow the divider.
    const path = activePathIds('topic-a')
    expect(path).toHaveLength(5)
    const dividerId = path[2]
    expect(path).toEqual(['b1', 'b2', dividerId, 'a1', 'a2'])
    expect(messageRow(dividerId)).toMatchObject({
      topicId: 'topic-a',
      parentId: 'b2',
      role: 'user',
      status: 'success',
      data: {
        parts: [
          { type: 'data-clear', data: { mergedFrom: { topicId: 'topic-a', name: 'Topic A', assistantId: 'asst-a' } } }
        ]
      }
    })

    // Every turn lives under one virtual root; side branches stay where they were.
    const rows = dbh.db.select().from(messageTable).where(eq(messageTable.topicId, 'topic-a')).all()
    expect(rows.filter((row) => row.parentId === null).map((row) => row.id)).toEqual(['vroot-topic-a'])
    expect(rows.map((row) => row.id).sort()).toEqual(
      ['vroot-topic-a', 'a1', 'a2', 'a2x', 'b1', 'b2', 'b2-branch', dividerId].sort()
    )
    expect(messageRow('b1')?.parentId).toBe('vroot-topic-a')
    expect(messageRow('b2-branch')?.parentId).toBe('b1')
    expect(messageRow('a2x')).toMatchObject({ parentId: 'a1', siblingsGroupId: 1 })

    // Behind a divider each conversation keeps its own context, so its anchors stay valid.
    expect(messageRow('b2')).toMatchObject({ stats: { contextTokens: 42 }, compactionSummary: 'summary of topic b' })

    // The moved reply keeps its file and now names the assistant that wrote it.
    expect(
      dbh.db.select().from(chatMessageFileRefTable).where(eq(chatMessageFileRefTable.sourceId, 'b2')).all()
    ).toHaveLength(1)
    expect(messageRow('b2')?.messageSnapshot).toEqual({
      id: 'asst-b',
      name: 'Writer',
      emoji: '✍️',
      model: { id: 'model-a', name: 'Model A', provider: 'provider-a' }
    })
    // The target's own replies still render with the target assistant.
    expect(messageRow('a2')?.messageSnapshot).toBeNull()

    expect(dbh.db.select().from(topicTable).where(eq(topicTable.id, 'topic-b')).all()).toEqual([])
    expect(dbh.db.select().from(messageTable).where(eq(messageTable.topicId, 'topic-b')).all()).toEqual([])
  })

  it('keeps the target first in manual order and drops stale context anchors without a divider', () => {
    topicService.merge({ targetId: 'topic-a', sourceIds: ['topic-b'], order: 'manual', divider: false })

    expect(activePathIds('topic-a')).toEqual(['a1', 'a2', 'b1', 'b2'])
    expect(messageRow('b1')?.parentId).toBe('a2')
    expect(
      dbh.db
        .select()
        .from(messageTable)
        .where(eq(messageTable.topicId, 'topic-a'))
        .all()
        .some((row) => row.data.parts?.some((part) => part.type === 'data-clear'))
    ).toBe(false)
    // B's turns now sit below A's, so a summary or token count measured without them is wrong.
    expect(messageRow('b2')?.stats?.contextTokens).toBeUndefined()
    expect(messageRow('b2')?.compactionSummary).toBeNull()
  })

  it('folds an empty source away without adding a divider', async () => {
    await dbh.db.insert(topicTable).values({ id: 'topic-empty', name: '', orderKey: 'a2', lastActivityAt: 50 })
    await dbh.db.insert(messageTable).values(withRoot('topic-empty', []))

    topicService.merge({
      targetId: 'topic-a',
      sourceIds: ['topic-empty'],
      order: 'chronological',
      divider: true
    })

    expect(activePathIds('topic-a')).toEqual(['a1', 'a2'])
    expect(dbh.db.select().from(topicTable).where(eq(topicTable.id, 'topic-empty')).all()).toEqual([])
  })

  it('rejects a pinned source and leaves every topic untouched', async () => {
    await dbh.db.insert(pinTable).values({ entityType: 'topic', entityId: 'topic-b', orderKey: 'a0' })

    expect(() =>
      topicService.merge({ targetId: 'topic-a', sourceIds: ['topic-b'], order: 'chronological', divider: true })
    ).toThrow(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }))

    expect(dbh.db.select().from(topicTable).where(isNull(topicTable.deletedAt)).all()).toHaveLength(2)
    expect(messageRow('b1')).toMatchObject({ topicId: 'topic-b', parentId: 'vroot-topic-b' })
  })

  it('rejects a source that is already in the Recycle Bin', async () => {
    await dbh.db.update(topicTable).set({ deletedAt: 1 }).where(eq(topicTable.id, 'topic-b'))

    expect(() =>
      topicService.merge({ targetId: 'topic-a', sourceIds: ['topic-b'], order: 'chronological', divider: true })
    ).toThrow(expect.objectContaining({ code: ErrorCode.NOT_FOUND }))
    expect(messageRow('b1')?.topicId).toBe('topic-b')
  })

  it('rejects merging a topic into itself', () => {
    expect(() =>
      topicService.merge({ targetId: 'topic-a', sourceIds: ['topic-a'], order: 'manual', divider: true })
    ).toThrow(expect.objectContaining({ code: ErrorCode.INVALID_OPERATION }))
  })
})
