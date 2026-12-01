import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { isVacuumWorthwhile, vacuumIfWorthwhile } from '@data/db/vacuum'

const MIB = 1024 * 1024

describe('vacuumIfWorthwhile', () => {
  let tempDir: string
  let dbPath: string
  let db: Database.Database

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'cs-vacuum-'))
    dbPath = join(tempDir, 'test.db')
    db = new Database(dbPath)
    db.pragma('journal_mode = WAL')
    db.exec('CREATE TABLE blob_row (id INTEGER PRIMARY KEY, body BLOB)')
  })

  afterEach(() => {
    db.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  function insertMiB(count: number): void {
    const insert = db.prepare('INSERT INTO blob_row (body) VALUES (?)')
    db.transaction(() => {
      for (let i = 0; i < count; i++) insert.run(Buffer.alloc(MIB, i))
    })()
  }

  it('shrinks the file and truncates the WAL once a delete frees at least 8 MiB and 20% of it', () => {
    insertMiB(12)
    db.exec('DELETE FROM blob_row')
    db.pragma('wal_checkpoint(TRUNCATE)')
    const sizeBefore = statSync(dbPath).size

    expect(vacuumIfWorthwhile(db)).toBe(true)

    expect(statSync(dbPath).size).toBeLessThan(sizeBefore - 8 * MIB)
    expect(statSync(`${dbPath}-wal`).size).toBe(0)
    expect(db.pragma('freelist_count', { simple: true })).toBe(0)
  })

  it('keeps the freed pages for reuse when the delete freed less than 8 MiB', () => {
    insertMiB(4)
    db.exec('DELETE FROM blob_row')

    expect(vacuumIfWorthwhile(db)).toBe(false)
    expect(db.pragma('freelist_count', { simple: true })).toBeGreaterThan(0)
  })
})

describe('isVacuumWorthwhile', () => {
  it('requires the freelist to be both 20% of the file and 8 MiB', () => {
    // 4 KiB pages: 40 MiB free is only 10% of a 400 MiB file, but 25% of a 160 MiB one.
    expect(isVacuumWorthwhile(4096, 102_400, 10_240)).toBe(false)
    expect(isVacuumWorthwhile(4096, 40_960, 10_240)).toBe(true)
    // 4 MiB free is 50% of an 8 MiB file, yet under the floor.
    expect(isVacuumWorthwhile(4096, 2_048, 1_024)).toBe(false)
    expect(isVacuumWorthwhile(4096, 0, 0)).toBe(false)
  })
})
