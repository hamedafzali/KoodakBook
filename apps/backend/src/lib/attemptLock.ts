import { query, queryOne } from './db'

/* The 5-tries-then-15-minutes lock on the parent PIN and the picture password.
 *
 * The try is counted BEFORE the guess is checked, in one statement. Checking
 * first and counting after let a burst of parallel guesses all read "not
 * locked yet" and all get an answer, so the lock never limited a script. */
const LOCKS = {
  pin:     { table: 'users',    attempts: 'pin_failed_attempts',     until: 'pin_locked_until' },
  picture: { table: 'children', attempts: 'picture_failed_attempts', until: 'picture_locked_until' },
} as const
export type LockKind = keyof typeof LOCKS

export const LOCK_THRESHOLD = 5
export const LOCK_MINUTES = 15

/** 'refused' = locked, don't check the guess. 'last' = check it, but a wrong
 *  guess is now locked out. 'allowed' = check it. A right guess must be
 *  followed by clearAttempts, which also lifts the lock 'last' just set. */
export async function takeAttempt(kind: LockKind, id: string): Promise<'refused' | 'last' | 'allowed'> {
  const { table, attempts, until } = LOCKS[kind]
  const row = await queryOne<{ last: boolean }>(
    `update ${table} set
       ${attempts} = case when ${attempts} + 1 >= $2 then 0 else ${attempts} + 1 end,
       ${until}    = case when ${attempts} + 1 >= $2 then now() + make_interval(mins => $3) else null end
     where id = $1 and (${until} is null or ${until} <= now())
     returning ${until} is not null as last`,
    [id, LOCK_THRESHOLD, LOCK_MINUTES],
  )
  if (!row) return 'refused'
  return row.last ? 'last' : 'allowed'
}

export async function clearAttempts(kind: LockKind, id: string): Promise<void> {
  const { table, attempts, until } = LOCKS[kind]
  await query(`update ${table} set ${attempts} = 0, ${until} = null where id = $1`, [id])
}
