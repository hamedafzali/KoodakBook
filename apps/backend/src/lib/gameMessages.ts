/* Parsing for what a game client sends over the socket. Everything here comes
 * from a device we don't control and is relayed to another family's child, so
 * a payload is either rebuilt field by field from known values or dropped. */

import { SIZE } from '@koodakbook/shared'

export const REACTIONS = ['👏', '🎉', '😄', '⭐', '💪'] as const
export const DEFAULT_TOKEN = '🧒'

export interface GameState { positions: number[]; current: number; die: number | null; winner: number | null }

const PLAYERS = 2

function field(payload: unknown, key: string): unknown {
  return typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : undefined
}
function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
}

/** A short non-empty string field (room and child ids), or null. */
export function parseId(payload: unknown, key: string): string | null {
  const v = field(payload, key)
  return typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null
}

export function parseGameState(payload: unknown): GameState | null {
  const state = field(payload, 'state')
  const positions = field(state, 'positions')
  const current = field(state, 'current')
  const die = field(state, 'die') ?? null
  const winner = field(state, 'winner') ?? null
  if (!Array.isArray(positions) || positions.length !== PLAYERS) return null
  if (!positions.every((p) => isInt(p, 0, SIZE))) return null
  if (!isInt(current, 0, PLAYERS - 1)) return null
  if (die !== null && !isInt(die, 1, 6)) return null
  if (winner !== null && !isInt(winner, 0, PLAYERS - 1)) return null
  return { positions: [...positions] as number[], current, die, winner }
}

/** Only the canned reactions the apps offer; never free text. */
export function parseReaction(payload: unknown): string | null {
  const v = field(payload, 'emoji')
  return (REACTIONS as readonly unknown[]).includes(v) ? (v as string) : null
}
