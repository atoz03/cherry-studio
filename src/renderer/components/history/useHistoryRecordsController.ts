import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { MergeTopicsDto } from '@shared/data/api/schemas/topics'

import type { HistoryRecordDescriptor } from './historyRecordsDescriptor'
import { ALL_SOURCE_ID, findAdjacentHistoryRecordAfterBulkDelete } from './historyRecordsHelpers'
import type { HistorySourceStatus } from './historyRecordsTypes'

interface UseHistoryRecordsControllerParams<T> {
  descriptor: HistoryRecordDescriptor<T>
  /** Records sorted by recency (used when the source filter is "all" and for post-delete adjacency). */
  timeSorted: readonly T[]
  /** Records grouped/sorted by source (used when a specific source is selected). */
  sourceSorted: readonly T[]
  activeRecordId?: string | null
}

export type SelectAllState = boolean | 'indeterminate'

export interface HistoryRecordsController<T> {
  searchText: string
  setSearchText: (value: string) => void
  selectedSourceId: string
  setSelectedSourceId: (id: string) => void
  selectedStatus: HistorySourceStatus
  setSelectedStatus: (status: HistorySourceStatus) => void
  visibleItems: readonly T[]
  selectedIds: string[]
  /** Selected records in display order. */
  selectedItems: readonly T[]
  selectedCount: number
  bulkDeleteCount: number
  selectAllState: SelectAllState
  selectionDisabled: boolean
  isSelected: (id: string) => boolean
  toggleSelection: (id: string, checked: boolean, selectRange?: boolean) => void
  toggleSelectAll: (checked: boolean) => void
  handleBulkDelete: () => Promise<void>
  handleBulkDeletePermanently: () => Promise<void>
  /** Resolves false when the merge failed, so its dialog can stay open. */
  handleBulkMerge: (request: MergeTopicsDto) => Promise<boolean>
  handleBulkMove: (targetId: string) => Promise<void>
  handleBulkExport: () => Promise<void>
  handleTogglePin: (item: T) => Promise<void>
}

/**
 * Owns the state, filtering, selection and batch handlers shared by both history modes. The
 * mode-specific data wiring lives in the descriptor; this hook stays entity-agnostic.
 *
 * It reads the descriptor's fields individually (rather than depending on the descriptor object) so
 * that `visibleItems` stays referentially stable as long as the wrapper memoizes the filter
 * predicates + `sources` — keeping the virtualized list from thrashing on unrelated re-renders.
 */
export function useHistoryRecordsController<T>({
  descriptor,
  timeSorted,
  sourceSorted,
  activeRecordId
}: UseHistoryRecordsControllerParams<T>): HistoryRecordsController<T> {
  const {
    getId,
    isPinned,
    getSourceId,
    statusOf,
    matchesSearch,
    filterRecord,
    sources,
    onBulkDelete,
    onBulkDeletePermanently,
    onBulkMerge,
    onActiveRecordChange,
    onBulkMove,
    onBulkExport,
    onTogglePin
  } = descriptor

  const [searchText, setSearchText] = useState('')
  const [selectedSourceId, setSelectedSourceId] = useState<string>(ALL_SOURCE_ID)
  const [selectedStatus, setSelectedStatus] = useState<HistorySourceStatus>(ALL_SOURCE_ID)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const selectionAnchorIdRef = useRef<string | null>(null)

  const visibleItems = useMemo(() => {
    const sorted = selectedSourceId === ALL_SOURCE_ID ? timeSorted : sourceSorted
    const base = filterRecord ? sorted.filter(filterRecord) : sorted

    const afterStatus =
      statusOf && selectedStatus !== ALL_SOURCE_ID ? base.filter((item) => statusOf(item) === selectedStatus) : base

    const afterSource =
      selectedSourceId === ALL_SOURCE_ID
        ? afterStatus
        : afterStatus.filter((item) => getSourceId(item) === selectedSourceId)

    const keywords = searchText.trim().toLowerCase()
    if (!keywords) return afterSource

    return afterSource.filter((item) => matchesSearch(item, keywords))
  }, [
    filterRecord,
    getSourceId,
    matchesSearch,
    searchText,
    selectedSourceId,
    selectedStatus,
    sourceSorted,
    statusOf,
    timeSorted
  ])

  // Reset the source filter when the selected source disappears (e.g. its assistant was deleted).
  useEffect(() => {
    if (selectedSourceId === ALL_SOURCE_ID) return
    if (sources.some((source) => source.id === selectedSourceId)) return

    setSelectedSourceId(ALL_SOURCE_ID)
  }, [selectedSourceId, sources])

  // Prune the selection down to currently-visible, non-pinned records.
  useEffect(() => {
    const visibleSelectableIds = new Set(
      visibleItems.filter((item) => !isPinned(getId(item))).map((item) => getId(item))
    )
    setSelectedIds((ids) => {
      const next = ids.filter((id) => visibleSelectableIds.has(id))
      return next.length === ids.length ? ids : next
    })
  }, [getId, isPinned, visibleItems])

  const selectableIds = useMemo(
    () => visibleItems.filter((item) => !isPinned(getId(item))).map((item) => getId(item)),
    [getId, isPinned, visibleItems]
  )
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedItems = useMemo(
    () => visibleItems.filter((item) => selectedIdSet.has(getId(item))),
    [getId, selectedIdSet, visibleItems]
  )
  const selectedDeletableIds = useMemo(() => selectedIds.filter((id) => !isPinned(id)), [isPinned, selectedIds])
  const selectedSelectableCount = useMemo(
    () => selectableIds.filter((id) => selectedIdSet.has(id)).length,
    [selectableIds, selectedIdSet]
  )
  const selectAllState: SelectAllState =
    selectableIds.length > 0 && selectedSelectableCount === selectableIds.length
      ? true
      : selectedSelectableCount > 0
        ? 'indeterminate'
        : false

  const isSelected = useCallback((id: string) => selectedIdSet.has(id), [selectedIdSet])

  useEffect(() => {
    if (selectedIds.length === 0 || !selectableIds.includes(selectionAnchorIdRef.current ?? '')) {
      selectionAnchorIdRef.current = null
    }
  }, [selectableIds, selectedIds])

  const toggleSelection = useCallback(
    (id: string, checked: boolean, selectRange = false) => {
      if (checked && isPinned(id)) return

      const anchorIndex = selectableIds.indexOf(selectionAnchorIdRef.current ?? '')
      const targetIndex = selectableIds.indexOf(id)
      const isRangeSelection = selectRange && anchorIndex !== -1 && targetIndex !== -1
      const changedIds = isRangeSelection
        ? selectableIds.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
        : [id]
      if (!isRangeSelection) selectionAnchorIdRef.current = id

      setSelectedIds((ids) => {
        const next = new Set(ids)
        for (const changedId of changedIds) {
          if (checked) next.add(changedId)
          else next.delete(changedId)
        }
        return [...next]
      })
    },
    [isPinned, selectableIds]
  )

  const toggleSelectAll = useCallback(
    (checked: boolean) => setSelectedIds(checked ? selectableIds : []),
    [selectableIds]
  )

  const handleTogglePin = useCallback(
    async (item: T) => {
      const result = await onTogglePin(item)
      if (result !== false) {
        setSelectedIds((ids) => ids.filter((id) => id !== getId(item)))
      }
    },
    [getId, onTogglePin]
  )

  /** Drops removed records from the selection and moves the active record off them. */
  const forgetRemovedRecords = useCallback(
    (removedIds: readonly string[], replacementId?: string) => {
      const removedIdSet = new Set(removedIds)
      setSelectedIds((current) => current.filter((id) => !removedIdSet.has(id)))
      if (!activeRecordId || !removedIdSet.has(activeRecordId)) return

      const nextItem = replacementId
        ? timeSorted.find((item) => getId(item) === replacementId)
        : findAdjacentHistoryRecordAfterBulkDelete(timeSorted, removedIds, activeRecordId, getId)
      onActiveRecordChange(nextItem ?? null)
    },
    [activeRecordId, getId, onActiveRecordChange, timeSorted]
  )

  const handleBulkDelete = useCallback(async () => {
    const ids = selectedDeletableIds
    if (ids.length === 0) return

    const { succeeded } = await onBulkDelete(ids)
    if (succeeded.length > 0) forgetRemovedRecords(succeeded)
  }, [forgetRemovedRecords, onBulkDelete, selectedDeletableIds])

  const handleBulkDeletePermanently = useCallback(async () => {
    const ids = selectedDeletableIds
    if (ids.length === 0 || !onBulkDeletePermanently) return

    const { succeeded } = await onBulkDeletePermanently(ids)
    if (succeeded.length > 0) forgetRemovedRecords(succeeded)
  }, [forgetRemovedRecords, onBulkDeletePermanently, selectedDeletableIds])

  const handleBulkMerge = useCallback(
    async (request: MergeTopicsDto) => {
      const mergedIds = await onBulkMerge?.(request)
      if (!mergedIds) return false
      // The merged-away conversations now continue inside the target.
      forgetRemovedRecords(mergedIds, request.targetId)
      return true
    },
    [forgetRemovedRecords, onBulkMerge]
  )

  const handleBulkMove = useCallback(
    async (targetId: string) => {
      const ids = selectedIds
      if (ids.length === 0 || !onBulkMove) return

      const movedIds = await onBulkMove(targetId, ids)
      if (!movedIds) return

      const movedIdSet = new Set(movedIds)
      setSelectedIds((current) => current.filter((id) => !movedIdSet.has(id)))
    },
    [onBulkMove, selectedIds]
  )

  const handleBulkExport = useCallback(async () => {
    if (selectedIds.length === 0 || !onBulkExport) return
    await onBulkExport(selectedIds)
  }, [onBulkExport, selectedIds])

  return {
    searchText,
    setSearchText,
    selectedSourceId,
    setSelectedSourceId,
    selectedStatus,
    setSelectedStatus,
    visibleItems,
    selectedIds,
    selectedItems,
    selectedCount: selectedIds.length,
    bulkDeleteCount: selectedDeletableIds.length,
    selectAllState,
    selectionDisabled: selectableIds.length === 0,
    isSelected,
    toggleSelection,
    toggleSelectAll,
    handleBulkDelete,
    handleBulkDeletePermanently,
    handleBulkMerge,
    handleBulkMove,
    handleBulkExport,
    handleTogglePin
  }
}
