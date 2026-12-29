import { randomInt } from 'crypto'

// No 0/O, 1/l/i: an admin reads this out to a parent.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/** A one-time password an admin hands to a parent, e.g. kb-7hqk-m2xv. */
export function tempPassword(): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  return `kb-${part()}-${part()}`
}
