// Topic CRUD, branch switching, ordering.

import { randomBytes } from 'node:crypto'

import type { SQL } from 'drizzle-orm'
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'

import { application } from '@application'
import { notifyDataApiDataChange } from '@data/dataApiDataChange'
import { assistantTable } from '@data/db/schemas/assistant'
import { chatMessageFileRefTable } from '@data/db/schemas/fileRelations'
import { messageTable } from '@data/db/schemas/message'
import { pinTable } from '@data/db/schemas/pin'
import { topicTable } from '@data/db/schemas/topic'
import { userModelTable } from '@data/db/schemas/userModel'
import type { DbOrTx } from '@data/db/types'
import { loggerService } from '@logger'
import { DataApiErrorFactory } from '@shared/data/api/errors'
import type { OrderRequest } from '@shared/data/api/schemas/_endpointHelpers'
import type { EntitySearchItem } from '@shared/data/api/schemas/search'
import {
  type CreateTopicDto,
  type DeleteTopicsResult,
  type DuplicateTopicDto,
  type LatestTopicQuery,
  type ListTopicsQuery,
  type MergeTopicsDto,
  type MergeTopicsResult,
  type MoveTopicDto,
  type ReassignTopicsDto,
  type ReassignTopicsResult,
  type ReusableTopicPlaceholderResponse,
  type ReuseOrCreateTopicDto,
  TOPIC_CLEANUP_REASONS,
  type TopicCleanupCandidatesResponse,
  type TopicCleanupReason,
  type UpdateTopicDto
} from '@shared/data/api/schemas/topics'
import type { CursorPaginationResponse, DataApiDataChangeEffect } from '@shared/data/api/types'
import type { Topic } from '@shared/data/types/topic'

import { getDataService, registerDataService } from './dataServiceRegistry'
import { pinService } from './PinService'
import { tagService } from './TagService'
import { applyMoves, insertWithOrderKey } from './utils/orderKey'
import {
  decodePinnedListCursor,
  encodeEntityCursor,
  encodeEntitySectionStart,
  encodePinCursor
} from './utils/pinnedListCursor'
import { nullsToUndefined, timestampToISO } from './utils/rowMappers'

const logger = loggerService.withContext('DataApi:TopicService')

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const SQLITE_INARRAY_CHUNK = 500
const SQLITE_INSERT_CHUNK = 100
const CLEANUP_STALE_MS = 180 * 24 * 60 * 60 * 1000
const CLEANUP_SMALL_TOPIC_MAX_MESSAGES = 3
const CLEANUP_TRIVIAL_TEXT_LENGTH = 20
const CLEANUP_PROMPT_PREFIX_LENGTH = 200

type TopicRow = typeof topicTable.$inferSelect
type TopicEntitySearchItem = Extract<EntitySearchItem, { type: 'topic' }>

function rowToTopic(row: TopicRow): Topic {
  // DB NULL ↔ domain `undefined` boundary — all of Topic's nullable columns are
  // `.optional()` (no `T | null`), so the `{...nullsToUndefined(row)}` skeleton
  // from data-api-in-main.md applies cleanly.
  const clean = nullsToUndefined(row)
  return {
    ...clean,
    lastActivityAt: timestampToISO(row.lastActivityAt),
    createdAt: timestampToISO(row.createdAt),
    updatedAt: timestampToISO(row.updatedAt),
    deletedAt: row.deletedAt != null ? timestampToISO(row.deletedAt) : undefined
  }
}

function copyChatMessageFileRefsBySourceIdMapTx(tx: DbOrTx, sourceIdMap: ReadonlyMap<string, string>): void {
  if (sourceIdMap.size === 0) return
  const sourceIds = [...sourceIdMap.keys()]
  const now = Date.now()

  for (let i = 0; i < sourceIds.length; i += SQLITE_INARRAY_CHUNK) {
    const chunk = sourceIds.slice(i, i + SQLITE_INARRAY_CHUNK)
    const sourceRefs = tx
      .select()
      .from(chatMessageFileRefTable)
      .where(inArray(chatMessageFileRefTable.sourceId, chunk))
      .all()
    const values = sourceRefs.flatMap((ref) => {
      const copiedSourceId = sourceIdMap.get(ref.sourceId)
      if (!copiedSourceId) return []
      return [
        {
          id: uuidv4(),
          fileEntryId: ref.fileEntryId,
          sourceId: copiedSourceId,
          role: ref.role,
          createdAt: now,
          updatedAt: now
        }
      ]
    })
    for (let j = 0; j < values.length; j += SQLITE_INSERT_CHUNK) {
      tx.insert(chatMessageFileRefTable)
        .values(values.slice(j, j + SQLITE_INSERT_CHUNK))
        .run()
    }
  }
}

function buildSearchPredicate(q: string | undefined): SQL | undefined {
  const trimmed = q?.trim()
  if (!trimmed) return undefined
  const escaped = trimmed.replace(/[\\%_]/g, '\\$&')
  const pattern = `%${escaped}%`
  return sql`${topicTable.name} LIKE ${pattern} ESCAPE '\\'`
}

function assertActiveAssistantTx(tx: Pick<DbOrTx, 'select'>, assistantId: string): void {
  const [assistant] = tx
    .select({ id: assistantTable.id })
    .from(assistantTable)
    .where(and(eq(assistantTable.id, assistantId), isNull(assistantTable.deletedAt)))
    .limit(1)
    .all()
  if (!assistant) throw DataApiErrorFactory.notFound('Assistant', assistantId)
}

export class TopicService {
  notifyReadModelChange(
    topicIds: readonly string[],
    kind: 'membership' | 'projection',
    options: { deleted?: boolean } = {}
  ): void {
    if (topicIds.length === 0) return
    const entityIds = [...new Set(topicIds)]
    // A terminal single delete scopes its by-id effect to that exact id; batches keep
    // one broadcast-wide entry per the shared data-change contract (batch = one entry,
    // and one entry can carry only one routeParams).
    const byIdEffects: DataApiDataChangeEffect[] =
      options.deleted && entityIds.length === 1
        ? [{ endpoint: '/topics/:id', routeParams: { id: entityIds[0] }, entityIds }]
        : [{ endpoint: '/topics/:id', entityIds }]
    notifyDataApiDataChange([
      { endpoint: '/topics', kind, entityIds },
      { endpoint: '/topics', kind: 'order', dimension: 'lastActivityAt', entityIds },
      ...byIdEffects,
      { endpoint: '/topics/latest' }
    ])
  }

  notifyPurged(topicIds: readonly string[]): void {
    if (topicIds.length === 0) return
    this.notifyReadModelChange(topicIds, 'membership')
    notifyDataApiDataChange([
      { endpoint: '/topics/:topicId/messages', kind: 'membership' },
      { endpoint: '/topics/:topicId/tree' },
      { endpoint: '/messages/:id' }
    ])
  }

  getById(id: string): Topic {
    const db = application.get('DbService').getDb()

    const [row] = db
      .select()
      .from(topicTable)
      .where(and(eq(topicTable.id, id), isNull(topicTable.deletedAt)))
      .limit(1)
      .all()

    if (!row) {
      throw DataApiErrorFactory.notFound('Topic', id)
    }

    return rowToTopic(row)
  }

  /**
   * The single most-recently-active non-deleted topic across all assistants, or
   * `null` when the library is empty.
   *
   * First-entry restore resumes the last-touched conversation. It cannot read the
   * regular first page of `listByCursor` for this: that page is pinned-first then
   * unpinned-by-`orderKey` (manual/creation order), so the globally latest-active
   * topic is not guaranteed to be on it. This `lastActivityAt DESC LIMIT 1` proves global
   * latest independent of how the rail happens to page.
   *
   * An optional `assistantId` narrows the scan to one assistant's topics — used by
   * per-assistant sidebar entries to resume that assistant's last conversation.
   */
  getLatestActive(query: LatestTopicQuery = {}): Topic | null {
    const db = application.get('DbService').getDb()
    const ownerFilter =
      query.assistantId === 'unlinked'
        ? isNull(assistantTable.id)
        : query.assistantId
          ? eq(assistantTable.id, query.assistantId)
          : undefined

    const [row] = db
      .select({ topic: topicTable })
      .from(topicTable)
      .leftJoin(assistantTable, and(eq(topicTable.assistantId, assistantTable.id), isNull(assistantTable.deletedAt)))
      .where(and(isNull(topicTable.deletedAt), ownerFilter))
      .orderBy(desc(topicTable.lastActivityAt), asc(topicTable.id))
      .limit(1)
      .all()

    return row ? rowToTopic(row.topic) : null
  }

  /**
   * Active, unpinned topics that look safe to clean up. Message bodies stay in SQLite: stage 1
   * reads topic rows, per-topic message counts and short first-prompt keys; stage 2 classifies
   * only topics with a few messages, in chunks. Duplicates keep a pinned copy, else the most
   * recently active one.
   */
  listCleanupCandidates(now = Date.now()): TopicCleanupCandidatesResponse {
    const db = application.get('DbService').getDb()
    const pinnedIds = new Set(
      db
        .select({ id: pinTable.entityId })
        .from(pinTable)
        .where(eq(pinTable.entityType, 'topic'))
        .all()
        .map((row) => row.id)
    )
    const topics = db
      .select({ id: topicTable.id, name: topicTable.name, lastActivityAt: topicTable.lastActivityAt })
      .from(topicTable)
      .where(isNull(topicTable.deletedAt))
      .orderBy(desc(topicTable.lastActivityAt), asc(topicTable.id))
      .all()
    // Covered by message_topic_created_idx; every topic owns exactly one virtual root row.
    const contentCountByTopic = new Map(
      db
        .select({ topicId: messageTable.topicId, count: sql<number>`count(*)` })
        .from(messageTable)
        .groupBy(messageTable.topicId)
        .all()
        .map((row) => [row.topicId, row.count - 1])
    )
    const firstPromptByTopic = new Map(
      db
        .all<{ topicId: string; promptLength: number; prefix: string; firstAt: number }>(
          sql`SELECT r.topic_id AS topicId, length(trim(m.searchable_text)) AS promptLength,
                lower(substr(trim(m.searchable_text), 1, ${CLEANUP_PROMPT_PREFIX_LENGTH})) AS prefix,
                min(m.created_at) AS firstAt
              FROM message r JOIN message m ON m.parent_id = r.id
              WHERE r.parent_id IS NULL AND r.deleted_at IS NULL AND m.role = 'user' AND m.deleted_at IS NULL
              GROUP BY r.topic_id`
        )
        .filter((row) => row.promptLength > 0)
        .map((row) => [row.topicId, `${row.promptLength}:${row.prefix}`])
    )

    const reasonsByTopic = new Map<string, Set<TopicCleanupReason>>()
    const flag = (topicId: string, reason: TopicCleanupReason) => {
      if (pinnedIds.has(topicId)) return
      const reasons = reasonsByTopic.get(topicId) ?? new Set()
      reasons.add(reason)
      reasonsByTopic.set(topicId, reasons)
    }
    // The first topic seen for a key is the one kept: pinned first, then most recently active.
    const keeperOrder = [...topics.filter((t) => pinnedIds.has(t.id)), ...topics.filter((t) => !pinnedIds.has(t.id))]
    const flagDuplicates = (
      keyOf: (topicId: string, name: string) => string | undefined,
      reason: TopicCleanupReason
    ) => {
      const seenKeys = new Set<string>()
      for (const topic of keeperOrder) {
        const key = keyOf(topic.id, topic.name)
        if (!key) continue
        if (seenKeys.has(key)) flag(topic.id, reason)
        else seenKeys.add(key)
      }
    }
    flagDuplicates((_, name) => name.trim().toLowerCase() || undefined, 'duplicate_title')
    flagDuplicates((topicId) => firstPromptByTopic.get(topicId), 'duplicate_prompt')

    const smallTopicIds: string[] = []
    for (const topic of topics) {
      const contentCount = contentCountByTopic.get(topic.id) ?? 0
      if (contentCount === 0) flag(topic.id, 'empty')
      else if (contentCount <= CLEANUP_SMALL_TOPIC_MAX_MESSAGES && !pinnedIds.has(topic.id))
        smallTopicIds.push(topic.id)
      if (topic.lastActivityAt < now - CLEANUP_STALE_MS) flag(topic.id, 'stale')
    }

    for (let i = 0; i < smallTopicIds.length; i += SQLITE_INARRAY_CHUNK) {
      const rows = db
        .select({
          topicId: messageTable.topicId,
          role: messageTable.role,
          status: messageTable.status,
          textLength: sql<number>`length(trim(${messageTable.searchableText}))`,
          // Drizzle renders bare column names here, so the correlation spells out the outer table.
          hasFile: sql<number>`exists (select 1 from chat_message_file_ref f where f.source_id = message.id)`
        })
        .from(messageTable)
        .where(
          and(
            inArray(messageTable.topicId, smallTopicIds.slice(i, i + SQLITE_INARRAY_CHUNK)),
            isNotNull(messageTable.parentId)
          )
        )
        .all()
      const statsByTopic = new Map<
        string,
        { prompts: number; replies: number; failedReplies: number; longest: number; hasFile: boolean }
      >()
      for (const row of rows) {
        const stats = statsByTopic.get(row.topicId) ?? {
          prompts: 0,
          replies: 0,
          failedReplies: 0,
          longest: 0,
          hasFile: false
        }
        if (row.role === 'user') stats.prompts++
        if (row.role === 'assistant') {
          stats.replies++
          if (row.status === 'error') stats.failedReplies++
        }
        stats.longest = Math.max(stats.longest, row.textLength)
        stats.hasFile ||= row.hasFile === 1
        statsByTopic.set(row.topicId, stats)
      }
      for (const [topicId, stats] of statsByTopic) {
        if (stats.prompts > 0 && stats.replies === 0) flag(topicId, 'no_reply')
        else if (stats.replies > 0 && stats.failedReplies === stats.replies) flag(topicId, 'error_only')
        else if (stats.prompts === 1 && stats.longest < CLEANUP_TRIVIAL_TEXT_LENGTH && !stats.hasFile) {
          flag(topicId, 'trivial')
        }
      }
    }

    return {
      candidates: topics.flatMap((topic) => {
        const reasons = reasonsByTopic.get(topic.id)
        if (!reasons) return []
        return [{ topicId: topic.id, reasons: TOPIC_CLEANUP_REASONS.filter((reason) => reasons.has(reason)) }]
      })
    }
  }

  /** Reuse or create one exact empty placeholder under a serialized write transaction. */
  reuseOrCreatePlaceholder(dto: ReuseOrCreateTopicDto): ReusableTopicPlaceholderResponse {
    const result = application.get('DbService').withWriteTx((tx) => {
      if (dto.assistantId) assertActiveAssistantTx(tx, dto.assistantId)

      const [reusable] = tx
        .select({ topic: topicTable })
        .from(topicTable)
        .leftJoin(assistantTable, and(eq(topicTable.assistantId, assistantTable.id), isNull(assistantTable.deletedAt)))
        .where(
          and(
            isNull(topicTable.deletedAt),
            dto.assistantId ? eq(assistantTable.id, dto.assistantId) : isNull(topicTable.assistantId),
            dto.excludeTopicId ? notInArray(topicTable.id, [dto.excludeTopicId]) : undefined,
            isNull(topicTable.activeNodeId),
            eq(topicTable.isNameManuallyEdited, false),
            sql`trim(${topicTable.name}) = ''`
          )
        )
        .orderBy(desc(topicTable.updatedAt), asc(topicTable.id))
        .limit(1)
        .all()

      if (reusable) return { row: reusable.topic, created: false }
      return {
        row: this.createTx(tx, { assistantId: dto.assistantId ?? undefined }),
        created: true
      }
    })

    if (result.created) {
      this.notifyReadModelChange([result.row.id], 'membership')
      logger.info('Created empty topic', { id: result.row.id })
    }

    return { topic: rowToTopic(result.row), created: result.created }
  }

  /** Monotonically advance a topic's activity time within the caller's write transaction. */
  advanceLastActivityAtTx(tx: DbOrTx, topicId: string, timestamp: number): void {
    const updated = tx
      .update(topicTable)
      .set({
        lastActivityAt: sql`max(${topicTable.lastActivityAt}, ${timestamp})`,
        updatedAt: sql`max(${topicTable.updatedAt}, ${timestamp})`
      })
      .where(and(eq(topicTable.id, topicId), isNull(topicTable.deletedAt)))
      .returning({ id: topicTable.id })
      .all()
    if (updated.length !== 1) throw DataApiErrorFactory.notFound('Topic', topicId)
  }

  ensureTraceId(topicId: string): string {
    return application.get('DbService').withWriteTx((tx) => {
      const [row] = tx
        .select({ traceId: topicTable.traceId })
        .from(topicTable)
        .where(and(eq(topicTable.id, topicId), isNull(topicTable.deletedAt)))
        .limit(1)
        .all()

      if (!row) {
        throw DataApiErrorFactory.notFound('Topic', topicId)
      }
      if (row.traceId) {
        return row.traceId
      }

      const traceId = randomBytes(16).toString('hex')
      tx.update(topicTable).set({ traceId }).where(eq(topicTable.id, topicId)).run()
      return traceId
    })
  }

  create(dto: CreateTopicDto): Topic {
    const row = application.get('DbService').withWriteTx((tx) => this.createTx(tx, dto))
    this.notifyReadModelChange([row.id], 'membership')

    logger.info('Created empty topic', { id: row.id })

    return rowToTopic(row)
  }

  private createTx(tx: DbOrTx, dto: CreateTopicDto): TopicRow {
    const createdAt = Date.now()
    const topicRow = insertWithOrderKey(
      tx,
      topicTable,
      {
        name: dto.name,
        assistantId: dto.assistantId,
        activeNodeId: null,
        lastActivityAt: createdAt,
        createdAt,
        updatedAt: createdAt
      },
      {
        pkColumn: topicTable.id,
        position: 'first',
        scope: isNull(topicTable.deletedAt)
      }
    ) as TopicRow
    getDataService('MessageService').createRootMessageTx(tx, topicRow.id)
    return topicRow
  }

  duplicate(sourceTopicId: string, dto: DuplicateTopicDto): Topic {
    const dbService = application.get('DbService')
    const messageService = getDataService('MessageService')

    const copiedTopic = dbService.withWriteTx((tx) => {
      const [sourceTopic] = tx
        .select()
        .from(topicTable)
        .where(and(eq(topicTable.id, sourceTopicId), isNull(topicTable.deletedAt)))
        .limit(1)
        .all()
      if (!sourceTopic) throw DataApiErrorFactory.notFound('Topic', sourceTopicId)

      const sourcePathRows = messageService.getPathRowsToNodeTx(tx, dto.nodeId, { topicId: sourceTopicId })

      const newTopicRow = insertWithOrderKey(
        tx,
        topicTable,
        {
          name: dto.name ?? sourceTopic.name,
          isNameManuallyEdited: dto.name !== undefined ? true : sourceTopic.isNameManuallyEdited,
          assistantId: sourceTopic.assistantId,
          activeNodeId: null
        },
        {
          pkColumn: topicTable.id,
          // Keep duplicated conversations aligned with newly created agent sessions: newest active work appears first.
          position: 'first',
          scope: isNull(topicTable.deletedAt)
        }
      ) as TopicRow

      // New topic is a creation path → create its virtual root before copying the path
      // (copyPathRowsTx reparents the copied head onto it).
      messageService.createRootMessageTx(tx, newTopicRow.id)

      const { copiedMessageIds, copiedActiveNodeId } = messageService.copyPathRowsTx(tx, sourcePathRows, {
        topicId: newTopicRow.id
      })

      // Intentionally copies only topic metadata, root-to-node messages, and chat-message file refs.
      // Pins, tags, trace links, and pruned siblings/descendants stay with their original rows.
      copyChatMessageFileRefsBySourceIdMapTx(tx, copiedMessageIds)

      const [updatedTopicRow] = tx
        .update(topicTable)
        .set({ activeNodeId: copiedActiveNodeId })
        .where(eq(topicTable.id, newTopicRow.id))
        .returning()
        .all()

      return rowToTopic(updatedTopicRow)
    })
    this.notifyReadModelChange([copiedTopic.id], 'membership')

    logger.info('Duplicated topic path into new topic', {
      sourceTopicId,
      nodeId: dto.nodeId,
      newTopicId: copiedTopic.id,
      activeNodeId: copiedTopic.activeNodeId
    })

    return copiedTopic
  }

  /**
   * Merge whole conversations into `dto.targetId` and remove the emptied source topics in one
   * transaction. Pinned sources are rejected so a merge never drops a pin silently. Callers
   * hold every topic's dispatch lock (IpcApi `topic.merge`), so no turn lands mid-merge.
   */
  merge(dto: MergeTopicsDto): MergeTopicsResult {
    const sourceIds = [...new Set(dto.sourceIds)]
    if (sourceIds.includes(dto.targetId)) {
      throw DataApiErrorFactory.invalidOperation('merge topics', 'the target cannot also be a source')
    }
    const topicIds = [dto.targetId, ...sourceIds]

    const topic = application.get('DbService').withWriteTx((tx) => {
      const rowById = new Map<string, TopicRow>()
      for (let i = 0; i < topicIds.length; i += SQLITE_INARRAY_CHUNK) {
        const rows = tx
          .select()
          .from(topicTable)
          .where(and(inArray(topicTable.id, topicIds.slice(i, i + SQLITE_INARRAY_CHUNK)), isNull(topicTable.deletedAt)))
          .all()
        for (const row of rows) rowById.set(row.id, row)
      }
      const missingId = topicIds.find((id) => !rowById.has(id))
      if (missingId) throw DataApiErrorFactory.notFound('Topic', missingId)
      const target = rowById.get(dto.targetId)!

      for (let i = 0; i < sourceIds.length; i += SQLITE_INARRAY_CHUNK) {
        const [pinned] = tx
          .select({ id: pinTable.entityId })
          .from(pinTable)
          .where(
            and(
              eq(pinTable.entityType, 'topic'),
              inArray(pinTable.entityId, sourceIds.slice(i, i + SQLITE_INARRAY_CHUNK))
            )
          )
          .limit(1)
          .all()
        if (pinned) throw DataApiErrorFactory.invalidOperation('merge topics', `topic ${pinned.id} is pinned`)
      }

      const orderedIds = dto.order === 'manual' ? topicIds : this.sortByFirstMessageTx(tx, topicIds, rowById)
      for (const sourceId of sourceIds) this.freezeMergedAuthorsTx(tx, rowById.get(sourceId)!, target.assistantId)

      const activeNodeId = getDataService('MessageService').mergeTopicTreesTx(
        tx,
        target.id,
        orderedIds.map((id) => {
          const row = rowById.get(id)!
          return {
            topicId: row.id,
            activeNodeId: row.activeNodeId,
            mergedFrom: { topicId: row.id, name: row.name, ...(row.assistantId && { assistantId: row.assistantId }) }
          }
        }),
        { divider: dto.divider }
      )
      this.purgeManyByIdsTx(tx, sourceIds, { requireAll: true, targetState: 'active' })

      const [updated] = tx
        .update(topicTable)
        .set({ activeNodeId, lastActivityAt: Math.max(...[...rowById.values()].map((row) => row.lastActivityAt)) })
        .where(eq(topicTable.id, target.id))
        .returning()
        .all()
      return rowToTopic(updated)
    })

    this.notifyPurged(sourceIds)
    this.notifyReadModelChange([dto.targetId], 'projection')
    logger.info('Merged topics', { targetId: dto.targetId, sourceCount: sourceIds.length, order: dto.order })

    return { topic, mergedIds: sourceIds }
  }

  /** Topic ids by their first message's time; empty topics go last. */
  private sortByFirstMessageTx(tx: DbOrTx, topicIds: string[], rowById: ReadonlyMap<string, TopicRow>): string[] {
    const firstAt = new Map<string, number>()
    for (let i = 0; i < topicIds.length; i += SQLITE_INARRAY_CHUNK) {
      const rows = tx
        .select({ topicId: messageTable.topicId, firstAt: sql<number>`min(${messageTable.createdAt})` })
        .from(messageTable)
        .where(
          and(
            inArray(messageTable.topicId, topicIds.slice(i, i + SQLITE_INARRAY_CHUNK)),
            isNotNull(messageTable.parentId)
          )
        )
        .groupBy(messageTable.topicId)
        .all()
      for (const row of rows) firstAt.set(row.topicId, row.firstAt)
    }
    const sortKey = (id: string) => firstAt.get(id) ?? Number.MAX_SAFE_INTEGER
    return [...topicIds].sort(
      (a, b) => sortKey(a) - sortKey(b) || rowById.get(a)!.createdAt - rowById.get(b)!.createdAt || a.localeCompare(b)
    )
  }

  /**
   * Replies without an author snapshot render with their topic's live assistant. Freeze the
   * source assistant onto them before they move, so the merged topic keeps showing who answered.
   */
  private freezeMergedAuthorsTx(tx: DbOrTx, source: TopicRow, targetAssistantId: string | null): void {
    if (!source.assistantId || source.assistantId === targetAssistantId) return
    const [assistant] = tx
      .select({ id: assistantTable.id, name: assistantTable.name, emoji: assistantTable.emoji })
      .from(assistantTable)
      .where(eq(assistantTable.id, source.assistantId))
      .limit(1)
      .all()
    if (!assistant) return

    const unfrozen = and(
      eq(messageTable.topicId, source.id),
      eq(messageTable.role, 'assistant'),
      isNull(messageTable.messageSnapshot)
    )
    const models = tx
      .select({
        id: userModelTable.id,
        providerId: userModelTable.providerId,
        modelId: userModelTable.modelId,
        name: userModelTable.name
      })
      .from(messageTable)
      .innerJoin(userModelTable, eq(messageTable.modelId, userModelTable.id))
      .where(unfrozen)
      .groupBy(userModelTable.id)
      .all()
    for (const model of models) {
      tx.update(messageTable)
        .set({
          messageSnapshot: {
            ...assistant,
            model: { id: model.modelId, name: model.name ?? model.modelId, provider: model.providerId }
          },
          updatedAt: messageTable.updatedAt
        })
        .where(and(unfrozen, eq(messageTable.modelId, model.id)))
        .run()
    }
  }

  /** Pin state and ordering go through `/pins` and `/topics/:id/order` — not this DTO. */
  update(id: string, dto: UpdateTopicDto): Topic {
    const dbService = application.get('DbService')

    const topic = dbService.withWriteTx((tx) => {
      const [existing] = tx
        .select({ id: topicTable.id })
        .from(topicTable)
        .where(and(eq(topicTable.id, id), isNull(topicTable.deletedAt)))
        .limit(1)
        .all()
      if (!existing) throw DataApiErrorFactory.notFound('Topic', id)

      const updates: Partial<typeof topicTable.$inferInsert> = {}
      if (dto.name !== undefined) {
        updates.name = dto.name
        // Name-only patches are user/manual renames. Auto-namers must opt out explicitly.
        updates.isNameManuallyEdited = dto.isNameManuallyEdited ?? true
      } else if (dto.isNameManuallyEdited !== undefined) {
        // Keep flag-only patches for repair/migration paths that need to adjust metadata.
        updates.isNameManuallyEdited = dto.isNameManuallyEdited
      }
      if (dto.assistantId !== undefined) {
        if (dto.assistantId !== null) {
          assertActiveAssistantTx(tx, dto.assistantId)
        }
        updates.assistantId = dto.assistantId
      }

      const [row] = tx.update(topicTable).set(updates).where(eq(topicTable.id, id)).returning().all()
      if (!row) throw DataApiErrorFactory.notFound('Topic', id)

      return rowToTopic(row)
    })
    this.notifyReadModelChange([id], 'projection')

    logger.info('Updated topic', { id, changes: Object.keys(dto) })

    return topic
  }

  /** Atomically update a topic's assistant and global order. */
  move(id: string, dto: MoveTopicDto): Topic {
    const topic = application.get('DbService').withWriteTx((tx) => {
      const [target] = tx
        .select({ id: topicTable.id })
        .from(topicTable)
        .where(and(eq(topicTable.id, id), isNull(topicTable.deletedAt)))
        .limit(1)
        .all()
      if (!target) throw DataApiErrorFactory.notFound('Topic', id)

      assertActiveAssistantTx(tx, dto.assistantId)

      if ('before' in dto.order || 'after' in dto.order) {
        const anchorId = 'before' in dto.order ? dto.order.before : dto.order.after
        if (anchorId === id) {
          const message = 'move: anchor topic must differ from the moved topic'
          throw DataApiErrorFactory.validation({ order: [message] }, message)
        }

        const [anchor] = tx
          .select({ assistantId: topicTable.assistantId })
          .from(topicTable)
          .where(and(eq(topicTable.id, anchorId), isNull(topicTable.deletedAt)))
          .limit(1)
          .all()
        if (!anchor) throw DataApiErrorFactory.notFound('Topic', anchorId)
        if (anchor.assistantId !== dto.assistantId) {
          const message = 'move: anchor topic must belong to the target assistant'
          throw DataApiErrorFactory.validation({ order: [message] }, message)
        }
      }

      tx.update(topicTable).set({ assistantId: dto.assistantId }).where(eq(topicTable.id, id)).run()
      applyMoves(tx, topicTable, [{ id, anchor: dto.order }], {
        pkColumn: topicTable.id,
        scope: isNull(topicTable.deletedAt)
      })

      const [row] = tx.select().from(topicTable).where(eq(topicTable.id, id)).limit(1).all()
      if (!row) throw DataApiErrorFactory.notFound('Topic', id)
      return rowToTopic(row)
    })
    this.notifyReadModelChange([id], 'projection')
    return topic
  }

  /** Move every active topic of one assistant to another in one write; topic order and pins are kept. */
  reassignAssistant(dto: ReassignTopicsDto): ReassignTopicsResult {
    if (dto.sourceAssistantId === dto.targetAssistantId) {
      const message = 'reassign: target assistant must differ from the source assistant'
      throw DataApiErrorFactory.validation({ targetAssistantId: [message] }, message)
    }

    const movedIds = application.get('DbService').withWriteTx((tx) => {
      assertActiveAssistantTx(tx, dto.targetAssistantId)
      return tx
        .update(topicTable)
        .set({ assistantId: dto.targetAssistantId })
        .where(and(eq(topicTable.assistantId, dto.sourceAssistantId), isNull(topicTable.deletedAt)))
        .returning({ id: topicTable.id })
        .all()
        .map((row) => row.id)
    })
    this.notifyReadModelChange(movedIds, 'projection')
    logger.info('Reassigned assistant topics', { ...dto, count: movedIds.length })

    return { movedIds }
  }

  /** Move an active topic to the Recycle Bin by default; permanently remove only a topic already there. */
  delete(id: string, options: { permanent?: boolean } = {}): void {
    const dbService = application.get('DbService')
    const deletedIds = dbService.withWriteTx((tx) =>
      options.permanent === true
        ? this.purgeManyByIdsTx(tx, [id], { requireAll: true })
        : this.trashManyByIdsTx(tx, [id], { requireAll: true })
    )
    this.notifyReadModelChange(deletedIds, 'membership', { deleted: true })
    pinService.notifyPurged()

    logger.info(options.permanent === true ? 'Permanently deleted topic' : 'Moved topic to Recycle Bin', { id })
  }

  deleteByIds(
    ids: string[],
    options: { permanent?: boolean; targetState?: 'active' | 'trashed' } = {}
  ): DeleteTopicsResult {
    const dbService = application.get('DbService')
    const deletedIds = dbService.withWriteTx((tx) =>
      options.permanent === true
        ? this.purgeManyByIdsTx(tx, ids, { requireAll: true, targetState: options.targetState })
        : this.trashManyByIdsTx(tx, ids, { requireAll: true })
    )
    this.notifyReadModelChange(deletedIds, 'membership', { deleted: true })
    if (deletedIds.length > 0) pinService.notifyPurged()

    logger.info(options.permanent === true ? 'Permanently deleted topics' : 'Moved topics to Recycle Bin', {
      count: deletedIds.length
    })

    return { deletedIds, deletedCount: deletedIds.length }
  }

  private trashManyByIdsTx(
    tx: DbOrTx,
    ids: string[],
    options: { requireAll?: boolean; deletedAt?: number } = {}
  ): string[] {
    const uniqueIds = Array.from(new Set(ids))
    if (uniqueIds.length === 0) return []

    const rows = tx
      .select({ id: topicTable.id })
      .from(topicTable)
      .where(and(inArray(topicTable.id, uniqueIds), isNull(topicTable.deletedAt)))
      .all()
    const trashedIds = rows.map((row) => row.id)

    if (options.requireAll && trashedIds.length !== uniqueIds.length) {
      const foundIds = new Set(trashedIds)
      const missingId = uniqueIds.find((candidate) => !foundIds.has(candidate)) ?? uniqueIds[0]
      throw DataApiErrorFactory.notFound('Topic', missingId)
    }
    if (trashedIds.length === 0) return []

    const deletedAt = options.deletedAt ?? Date.now()
    for (let i = 0; i < trashedIds.length; i += SQLITE_INARRAY_CHUNK) {
      tx.update(topicTable)
        .set({ deletedAt })
        .where(inArray(topicTable.id, trashedIds.slice(i, i + SQLITE_INARRAY_CHUNK)))
        .run()
    }
    tagService.purgeForEntitiesTx(tx, 'topic', trashedIds)
    pinService.purgeForEntitiesTx(tx, 'topic', trashedIds)

    return trashedIds
  }

  private purgeManyByIdsTx(
    tx: DbOrTx,
    ids: string[],
    options: { requireAll?: boolean; targetState?: 'active' | 'trashed' } = {}
  ): string[] {
    const uniqueIds = Array.from(new Set(ids))
    if (uniqueIds.length === 0) return []

    const deletedIds: string[] = []
    for (let i = 0; i < uniqueIds.length; i += SQLITE_INARRAY_CHUNK) {
      const rows = tx
        .select({ id: topicTable.id })
        .from(topicTable)
        .where(
          and(
            inArray(topicTable.id, uniqueIds.slice(i, i + SQLITE_INARRAY_CHUNK)),
            options.targetState === 'active' ? isNull(topicTable.deletedAt) : isNotNull(topicTable.deletedAt)
          )
        )
        .all()
      deletedIds.push(...rows.map((row) => row.id))
    }

    if (options.requireAll && deletedIds.length !== uniqueIds.length) {
      const foundIds = new Set(deletedIds)
      const missingId = uniqueIds.find((candidate) => !foundIds.has(candidate)) ?? uniqueIds[0]
      throw DataApiErrorFactory.notFound('Topic', missingId)
    }
    if (deletedIds.length === 0) return []

    const messageService = getDataService('MessageService')
    for (let i = 0; i < deletedIds.length; i += SQLITE_INARRAY_CHUNK) {
      const chunk = deletedIds.slice(i, i + SQLITE_INARRAY_CHUNK)
      messageService.purgeByTopicIdsTx(tx, chunk)
      tagService.purgeForEntitiesTx(tx, 'topic', chunk)
      pinService.purgeForEntitiesTx(tx, 'topic', chunk)
      tx.delete(topicTable).where(inArray(topicTable.id, chunk)).run()
    }

    return deletedIds
  }

  restore(id: string): Topic {
    const [row] = application
      .get('DbService')
      .getDb()
      .update(topicTable)
      .set({ deletedAt: null })
      .where(and(eq(topicTable.id, id), isNotNull(topicTable.deletedAt)))
      .returning()
      .all()
    if (!row) throw DataApiErrorFactory.notFound('Topic', id)

    this.notifyReadModelChange([id], 'membership')
    logger.info('Restored topic', { id })
    return rowToTopic(row)
  }

  purgeExpiredTx(tx: DbOrTx, cutoffMs: number, limit: number): string[] {
    const rows = tx
      .select({ id: topicTable.id })
      .from(topicTable)
      .where(and(isNotNull(topicTable.deletedAt), lt(topicTable.deletedAt, cutoffMs)))
      .limit(limit)
      .all()
    return this.purgeManyByIdsTx(
      tx,
      rows.map((row) => row.id)
    )
  }

  setActiveNode(topicId: string, nodeId: string): { activeNodeId: string } {
    application.get('DbService').withWriteTx((tx) => this.setActiveNodeTx(tx, topicId, nodeId))
    notifyDataApiDataChange([
      {
        endpoint: '/topics/:topicId/messages',
        kind: 'membership',
        routeParams: { topicId },
        entityIds: [nodeId]
      },
      { endpoint: '/topics/:topicId/tree', routeParams: { topicId }, entityIds: [nodeId] },
      { endpoint: '/topics', kind: 'projection', entityIds: [topicId] },
      { endpoint: '/topics/:id', routeParams: { id: topicId }, entityIds: [topicId] }
    ])
    logger.info('Set active node', { topicId, activeNodeId: nodeId })
    return { activeNodeId: nodeId }
  }

  /**
   * Tx-aware variant — composes inside a caller's transaction (e.g.
   * MessageService.create / fork). Validates the topic is not soft-deleted
   * and the message belongs to it. Skip validation by passing `assumeValid`
   * when the caller has already verified the (topicId, nodeId) pair.
   */
  setActiveNodeTx(tx: DbOrTx, topicId: string, nodeId: string, options: { assumeValid?: boolean } = {}): void {
    if (!options.assumeValid) {
      const [topic] = tx
        .select({ id: topicTable.id })
        .from(topicTable)
        .where(and(eq(topicTable.id, topicId), isNull(topicTable.deletedAt)))
        .limit(1)
        .all()
      if (!topic) throw DataApiErrorFactory.notFound('Topic', topicId)

      const [message] = tx
        .select({ topicId: messageTable.topicId, role: messageTable.role })
        .from(messageTable)
        .where(and(eq(messageTable.id, nodeId), isNull(messageTable.deletedAt)))
        .limit(1)
        .all()
      if (!message || message.topicId !== topicId) {
        throw DataApiErrorFactory.notFound('Message', nodeId)
      }
      // The virtual root is structural and never the active node — pointing activeNodeId
      // at it would make the branch/tree reads resolve to an empty conversation.
      if (message.role === 'root') {
        throw DataApiErrorFactory.invalidOperation(
          'set active node to the virtual root',
          'the virtual root cannot be the active node'
        )
      }
    }

    const updated = tx
      .update(topicTable)
      .set({ activeNodeId: nodeId })
      .where(and(eq(topicTable.id, topicId), isNull(topicTable.deletedAt)))
      .returning({ id: topicTable.id })
      .all()
    if (updated.length !== 1) throw DataApiErrorFactory.notFound('Topic', topicId)
  }

  clearActiveNodeTx(tx: DbOrTx, topicId: string): void {
    const updated = tx
      .update(topicTable)
      .set({ activeNodeId: null })
      .where(and(eq(topicTable.id, topicId), isNull(topicTable.deletedAt)))
      .returning({ id: topicTable.id })
      .all()
    if (updated.length !== 1) throw DataApiErrorFactory.notFound('Topic', topicId)
  }

  /**
   * Two-section page: pinned topics (via `pin` JOIN, ordered by `pin.orderKey`)
   * then unpinned (ordered by `topic.orderKey ASC, id ASC` — manual/creation
   * drag order). A partial pin page spills into the unpinned section to fill
   * `limit`. This mirrors `AgentSessionService.listByCursor` so both rails share
   * one pagination contract (pinned-first, then manual order); recency ordering
   * for the time-grouped view is applied by the renderer over the loaded list.
   */
  listByCursor(query: ListTopicsQuery = {}): CursorPaginationResponse<Topic> {
    const db = application.get('DbService').getDb()
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
    const cursor = decodePinnedListCursor(query.cursor, 'topic')
    const search = buildSearchPredicate(query.q)
    const idFilter = query.ids ? inArray(topicTable.id, query.ids) : undefined
    const inTrash = query.inTrash === true

    const items: Array<{ topic: Topic; pinOrderKey?: string }> = []

    if (!inTrash && cursor.section === 'pin') {
      const pinAfter = cursor.orderKey
        ? or(
            gt(pinTable.orderKey, cursor.orderKey),
            and(eq(pinTable.orderKey, cursor.orderKey), gt(topicTable.id, cursor.id))
          )
        : undefined
      const pinRows = db
        .select({ topic: topicTable, pinOrderKey: pinTable.orderKey })
        .from(topicTable)
        .innerJoin(pinTable, and(eq(pinTable.entityType, 'topic'), eq(pinTable.entityId, topicTable.id)))
        .where(and(isNull(topicTable.deletedAt), idFilter, pinAfter, search))
        .orderBy(asc(pinTable.orderKey), asc(topicTable.id))
        .limit(limit + 1)
        .all()

      // Stale pin cursor (anchor row deleted between requests) → 0 rows for a
      // non-empty `cursor.orderKey`. Hand back an entity-section-start cursor so
      // the next call advances cleanly instead of restarting topics from the top.
      if (pinRows.length === 0 && cursor.orderKey !== '') {
        return { items: [], nextCursor: encodeEntitySectionStart() }
      }

      const hasMoreInPin = pinRows.length > limit
      for (const row of pinRows.slice(0, limit)) {
        items.push({ topic: rowToTopic(row.topic), pinOrderKey: row.pinOrderKey })
      }

      if (hasMoreInPin) {
        const last = items[items.length - 1]
        return {
          items: items.map((i) => i.topic),
          nextCursor: encodePinCursor(last.pinOrderKey ?? '', last.topic.id)
        }
      }

      if (items.length >= limit) {
        return {
          items: items.map((i) => i.topic),
          nextCursor: encodeEntitySectionStart()
        }
      }
    }

    // Tuple cursor `(orderKey, id)` over `ORDER BY orderKey ASC, id ASC`: the id
    // tiebreaker prevents dedup/skip across pages when two rows share an orderKey.
    const remaining = limit - items.length
    const pinnedSubquery = db.select({ id: pinTable.entityId }).from(pinTable).where(eq(pinTable.entityType, 'topic'))

    let topicAfter: SQL | undefined
    if (cursor.section === 'entity' && cursor.orderKey !== null) {
      topicAfter = inTrash
        ? or(
            lt(topicTable.updatedAt, Number(cursor.orderKey)),
            and(eq(topicTable.updatedAt, Number(cursor.orderKey)), gt(topicTable.id, cursor.id))
          )
        : or(
            gt(topicTable.orderKey, cursor.orderKey),
            and(eq(topicTable.orderKey, cursor.orderKey), gt(topicTable.id, cursor.id))
          )
    }

    const topicRows = db
      .select()
      .from(topicTable)
      .where(
        and(
          inTrash ? isNotNull(topicTable.deletedAt) : isNull(topicTable.deletedAt),
          idFilter,
          notInArray(topicTable.id, pinnedSubquery),
          topicAfter,
          search
        )
      )
      .orderBy(
        ...(inTrash ? [desc(topicTable.updatedAt), asc(topicTable.id)] : [asc(topicTable.orderKey), asc(topicTable.id)])
      )
      .limit(remaining + 1)
      .all()

    const hasMoreInTopic = topicRows.length > remaining
    for (const row of topicRows.slice(0, remaining)) {
      items.push({ topic: rowToTopic(row) })
    }

    let nextCursor: string | undefined
    if (hasMoreInTopic) {
      const last = topicRows[remaining - 1]
      nextCursor = encodeEntityCursor(inTrash ? String(last.updatedAt) : last.orderKey, last.id)
    }

    return { items: items.map((i) => i.topic), nextCursor }
  }

  search(query: { q: string; limit: number; updatedAtFrom?: number }): TopicEntitySearchItem[] {
    const db = application.get('DbService').getDb()
    const limit = Math.min(query.limit, MAX_LIMIT)
    const filters: SQL[] = [isNull(topicTable.deletedAt)]
    const search = buildSearchPredicate(query.q)
    if (search) filters.push(search)
    if (query.updatedAtFrom !== undefined) {
      filters.push(gte(topicTable.updatedAt, query.updatedAtFrom))
    }

    const rows = db
      .select({
        id: topicTable.id,
        name: topicTable.name,
        assistantId: topicTable.assistantId,
        assistantName: assistantTable.name,
        lastActivityAt: topicTable.lastActivityAt
      })
      .from(topicTable)
      .leftJoin(assistantTable, and(eq(topicTable.assistantId, assistantTable.id), isNull(assistantTable.deletedAt)))
      .where(and(...filters))
      .orderBy(desc(topicTable.lastActivityAt), asc(topicTable.id))
      .limit(limit)
      .all()

    return rows.map((row) => ({
      type: 'topic',
      id: row.id,
      title: row.name,
      subtitle: row.assistantName ?? undefined,
      lastActivityAt: timestampToISO(row.lastActivityAt),
      target: { topicId: row.id, assistantId: row.assistantId ?? undefined }
    }))
  }

  reorder(id: string, anchor: OrderRequest): void {
    const db = application.get('DbService').getDb()
    db.transaction((tx) => {
      applyMoves(tx, topicTable, [{ id, anchor }], {
        pkColumn: topicTable.id,
        scope: isNull(topicTable.deletedAt)
      })
    })
  }

  reorderBatch(moves: Array<{ id: string; anchor: OrderRequest }>): void {
    if (moves.length === 0) return

    const db = application.get('DbService').getDb()
    db.transaction((tx) => {
      applyMoves(tx, topicTable, moves, {
        pkColumn: topicTable.id,
        scope: isNull(topicTable.deletedAt)
      })
    })
  }

  listIdsByAssistantTx(tx: DbOrTx, assistantId: string): string[] {
    return tx
      .select({ id: topicTable.id })
      .from(topicTable)
      .where(eq(topicTable.assistantId, assistantId))
      .orderBy(asc(topicTable.id))
      .all()
      .map((row) => row.id)
  }

  listActiveIdsByAssistant(assistantId: string): string[] {
    return application
      .get('DbService')
      .getDb()
      .select({ id: topicTable.id })
      .from(topicTable)
      .where(and(eq(topicTable.assistantId, assistantId), isNull(topicTable.deletedAt)))
      .orderBy(asc(topicTable.id))
      .all()
      .map((row) => row.id)
  }

  deleteByAssistantId(assistantId: string): DeleteTopicsResult {
    const dbService = application.get('DbService')
    const deletedIds = dbService.withWriteTx((tx) => this.deleteByAssistantIdTx(tx, assistantId))
    this.notifyReadModelChange(deletedIds, 'membership', { deleted: true })
    if (deletedIds.length > 0) pinService.notifyPurged()

    logger.info('Deleted assistant topics', { assistantId, count: deletedIds.length })

    return { deletedIds, deletedCount: deletedIds.length }
  }

  deleteByAssistantIdTx(
    tx: DbOrTx,
    assistantId: string,
    options: { validateAssistant?: boolean; deletedAt?: number; permanent?: boolean } = {}
  ): string[] {
    if (options.validateAssistant ?? true) {
      assertActiveAssistantTx(tx, assistantId)
    }

    const rows = tx
      .select({ id: topicTable.id })
      .from(topicTable)
      .where(and(eq(topicTable.assistantId, assistantId), options.permanent ? undefined : isNull(topicTable.deletedAt)))
      .all()

    if (options.permanent) {
      const ids = rows.map((row) => row.id)
      return [
        ...this.purgeManyByIdsTx(tx, ids, { targetState: 'active' }),
        ...this.purgeManyByIdsTx(tx, ids, { targetState: 'trashed' })
      ]
    }

    return this.trashManyByIdsTx(
      tx,
      rows.map((row) => row.id),
      { deletedAt: options.deletedAt }
    )
  }
}

export const topicService = new TopicService()

registerDataService('TopicService', topicService)
