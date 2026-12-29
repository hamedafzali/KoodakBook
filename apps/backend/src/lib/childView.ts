/* What a session may see of a child's row. A kid-login token can be had by
 * typing a username, so it must never receive what logs someone in as a child
 * (username, picture password) or links them to strangers (friend code). */
const ACCOUNT_FIELDS = [
  'username', 'picture_password', 'picture_failed_attempts', 'picture_locked_until', 'friend_code',
]

export function childView<T extends object>(child: T, scope: unknown): Partial<T> {
  if (scope !== 'child') return child
  return Object.fromEntries(Object.entries(child).filter(([k]) => !ACCOUNT_FIELDS.includes(k))) as Partial<T>
}
