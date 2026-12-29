import { Pool, type PoolClient } from 'pg'

if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL')

export const db = new Pool({ connectionString: process.env.DATABASE_URL })

// An idle connection dropping (Postgres restarting, a network blip) is emitted
// here. Unhandled, it is an uncaught exception that exits the process; the
// pool replaces the connection by itself, so logging it is enough.
db.on('error', (err) => { console.error('[db] idle connection lost:', err.message) })

/**
 * Run `fn` inside a single transaction on a dedicated pooled client, so a
 * read-then-write sequence (e.g. SELECT ... FOR UPDATE → UPDATE) is atomic and
 * a concurrent writer can't slip a lost update in between. Commits on success,
 * rolls back on throw, always releases the client.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect()
  // The pool's own listener is off while a client is checked out, so a
  // connection lost mid-transaction needs one here for the same reason.
  let broken: Error | undefined
  const onError = (err: Error) => { broken = err }
  client.on('error', onError)
  try {
    await client.query('begin')
    const result = await fn(client)
    await client.query('commit')
    return result
  } catch (err) {
    // A failed rollback must not hide the error that caused it; the client is
    // unusable then, so it is dropped rather than returned to the pool.
    await client.query('rollback').catch((e: Error) => { broken = e })
    throw err
  } finally {
    client.off('error', onError)
    client.release(broken)
  }
}

export async function query<T extends object = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const result = await db.query(sql, params)
  return result.rows as T[]
}

export async function queryOne<T extends object = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(sql, params)
  return rows[0] ?? null
}
