import type { BaseMigrator } from './BaseMigrator'

/** Loads every migrator on demand, so boots with no pending migration skip parsing them. */
export async function loadAllMigrators(): Promise<BaseMigrator[]> {
  const { getAllMigrators } = await import('./migratorRegistry')
  return getAllMigrators()
}
