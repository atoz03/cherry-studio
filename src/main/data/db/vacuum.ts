import type Database from 'better-sqlite3'

/**
 * VACUUM only when the freelist is BOTH a large fraction of the file AND past an absolute floor.
 * The fraction skips rewriting a huge database to reclaim a relatively tiny delete (whose freed
 * pages later writes reuse anyway); the floor skips the whole-file rewrite when there is little
 * to actually return.
 */
const VACUUM_MIN_FREELIST_RATIO = 0.2
const VACUUM_MIN_FREED_BYTES = 8 * 1024 * 1024

/** Whether a freelist of `freelistCount` pages in a `pageCount`-page file is worth a VACUUM. */
export function isVacuumWorthwhile(pageSize: number, pageCount: number, freelistCount: number): boolean {
  return (
    pageCount > 0 &&
    freelistCount / pageCount >= VACUUM_MIN_FREELIST_RATIO &&
    freelistCount * pageSize >= VACUUM_MIN_FREED_BYTES
  )
}

/**
 * VACUUM `sqlite` when its freelist crossed the threshold, then truncate the WAL the rewrite went
 * through. VACUUM cannot run inside a transaction, so call it after bulk deletes have committed.
 * Returns whether a VACUUM ran.
 */
export function vacuumIfWorthwhile(sqlite: Database.Database): boolean {
  const read = (pragma: string) => Number(sqlite.pragma(pragma, { simple: true }) ?? 0)
  if (!isVacuumWorthwhile(read('page_size'), read('page_count'), read('freelist_count'))) return false

  sqlite.exec('VACUUM')
  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  return true
}
