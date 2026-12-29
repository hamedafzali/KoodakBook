import type { Server, Socket } from 'socket.io'
import { verifyToken } from './jwt'
import { randomBytes } from 'crypto'
import { query, queryOne } from './db'
import { DEFAULT_TOKEN, parseGameState, parseId, parseReaction } from './gameMessages'

/**
 * Realtime layer for online play (turn-based مارپله). Kept deliberately simple:
 * game state is client-authoritative and relayed between the two players — no
 * competitive stakes, so no server-side simulation. Safety: a socket is
 * authenticated as (parent, child); you can only invite an accepted friend;
 * only canned emoji reactions travel between players (never free text), names
 * come from the database, and nothing a client sends is relayed unparsed.
 */
interface SData { userId: string; childId: string; name: string; emoji: string }

const online = new Map<string, Set<string>>()          // childId → socketIds
const pending = new Map<string, { fromChildId: string; fromName: string; fromEmoji: string; fromSocketId: string; toChildId: string }>()
// Games in progress. A room leaves this map when its game is won (game:move
// with a winner), left (game:leave) or dropped (a player disconnects), so a
// drop after a finished game doesn't tell anyone their friend "left".
const rooms = new Map<string, { players: { childId: string; name: string; emoji: string }[] }>()

const data = (s: Socket) => s.data as SData
const randomId = () => randomBytes(8).toString('hex')

function addOnline(childId: string, sid: string) {
  if (!online.has(childId)) online.set(childId, new Set())
  online.get(childId)!.add(sid)
}
function removeOnline(childId: string, sid: string) {
  const set = online.get(childId)
  if (!set) return
  set.delete(sid)
  if (set.size === 0) online.delete(childId)
}

async function friendIds(childId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `select c.id from friendships f
       join children c on c.id = case when f.requester_child_id = $1 then f.addressee_child_id else f.requester_child_id end
      where (f.requester_child_id = $1 or f.addressee_child_id = $1) and f.status = 'accepted'`,
    [childId])
  return rows.map((r) => r.id)
}

// Tell this child's online friends to refresh their presence (someone they know
// just came online or went offline).
// Never rejects: callers don't wait for it, so an error would go unhandled.
async function nudgeFriends(io: Server, childId: string) {
  try {
    const ids = await friendIds(childId)
    for (const fid of ids) {
      const socks = online.get(fid)
      if (socks) for (const sid of socks) io.to(sid).emit('presence:refresh')
    }
  } catch (err) { console.error('[realtime] presence nudge failed:', err) }
}

/** Listen for a client message without letting it take the process down: a
 *  throw or rejection inside a socket.io listener is otherwise uncaught. */
function listen(socket: Socket, event: string, handler: (payload: unknown) => void | Promise<void>) {
  socket.on(event, async (payload: unknown) => {
    try { await handler(payload) } catch (err) { console.error(`[realtime] ${event} failed:`, err) }
  })
}

// Forget invitations sent from a device that is gone or has sent a newer one.
function dropInvites(fromSocketId: string) {
  for (const [roomId, inv] of pending) if (inv.fromSocketId === fromSocketId) pending.delete(roomId)
}

async function areFriends(a: string, b: string): Promise<boolean> {
  const row = await queryOne(
    `select 1 from friendships
      where status = 'accepted'
        and ((requester_child_id = $1 and addressee_child_id = $2)
          or (requester_child_id = $2 and addressee_child_id = $1)) limit 1`,
    [a, b])
  return !!row
}

export function setupRealtime(io: Server) {
  io.use(async (socket, next) => {
    try {
      const { token, childId } = socket.handshake.auth ?? {}
      if (!token || !childId) return next(new Error('unauthorized'))
      const { sub: userId, scope, childId: tokenChildId } = verifyToken(String(token))
      // A kid-login socket is locked to its own child — otherwise one
      // sibling's token could open a realtime session as another.
      if (scope === 'child' && tokenChildId !== String(childId)) return next(new Error('forbidden'))
      const owned = await queryOne<{ name: string }>(
        `select c.name from children c join users u on u.id = c.parent_id
          where c.id = $1 and c.parent_id = $2 and u.status = 'active'`, [String(childId), userId])
      if (!owned) return next(new Error('forbidden'))
      // The apps also send childName/emoji; both are ignored, because they are
      // shown to another family's child and a client can put any text there.
      socket.data = { userId, childId: String(childId), name: owned.name, emoji: DEFAULT_TOKEN } as SData
      next()
    } catch { next(new Error('unauthorized')) }
  })

  io.on('connection', (socket) => {
    const d = data(socket)
    addOnline(d.childId, socket.id)
    void nudgeFriends(io, d.childId)

    // Which of my friends are online right now.
    listen(socket, 'presence:friends', async () => {
      const ids = await friendIds(d.childId)
      socket.emit('presence:online', { ids: ids.filter((id) => online.has(id)) })
    })

    // Invite an (accepted) friend to play.
    listen(socket, 'invite', async (payload) => {
      const toChildId = parseId(payload, 'toChildId')
      if (!toChildId || !(await areFriends(d.childId, toChildId))) return
      const targets = online.get(toChildId)
      if (!targets || targets.size === 0) { socket.emit('invite:offline', { toChildId }); return }
      // One open invitation per device; a new one replaces the last.
      dropInvites(socket.id)
      const roomId = randomId()
      pending.set(roomId, { fromChildId: d.childId, fromName: d.name, fromEmoji: d.emoji, fromSocketId: socket.id, toChildId })
      for (const sid of targets) {
        io.to(sid).emit('invite:incoming', { roomId, fromChildId: d.childId, fromName: d.name, fromEmoji: d.emoji })
      }
    })

    listen(socket, 'invite:accept', (payload) => {
      const roomId = parseId(payload, 'roomId')
      if (!roomId) return
      const inv = pending.get(roomId)
      if (!inv) { socket.emit('invite:gone'); return }
      if (inv.toChildId !== d.childId) return
      pending.delete(roomId)
      const inviter = io.sockets.sockets.get(inv.fromSocketId)
      if (!inviter) { socket.emit('invite:gone'); return }
      const players = [
        { childId: inv.fromChildId, name: inv.fromName, emoji: inv.fromEmoji },
        { childId: d.childId, name: d.name, emoji: d.emoji },
      ]
      rooms.set(roomId, { players })
      inviter.join(roomId)
      socket.join(roomId)
      io.to(roomId).emit('game:start', { roomId, players, firstTurn: 0 })
    })

    listen(socket, 'invite:decline', (payload) => {
      const roomId = parseId(payload, 'roomId')
      const inv = roomId ? pending.get(roomId) : undefined
      if (!roomId || !inv || inv.toChildId !== d.childId) return
      pending.delete(roomId)
      io.to(inv.fromSocketId).emit('invite:declined', { name: d.name })
    })

    // The room named in a message, only if this socket is playing in it.
    // (A socket is also always in a room named after its own id: not a game.)
    const myRoom = (payload: unknown): string | null => {
      const roomId = parseId(payload, 'roomId')
      return roomId && roomId !== socket.id && socket.rooms.has(roomId) ? roomId : null
    }

    // Turn state relayed to the other player(s).
    listen(socket, 'game:move', (payload) => {
      const roomId = myRoom(payload)
      const state = parseGameState(payload)
      if (!roomId || !state) return
      socket.to(roomId).emit('game:state', { state })
      // A won game stops counting as in progress (see `rooms` and
      // 'disconnecting' below).
      if (state.winner !== null) rooms.delete(roomId)
    })

    // Canned emoji reaction only — no free text ever.
    listen(socket, 'game:react', (payload) => {
      const roomId = myRoom(payload)
      const emoji = parseReaction(payload)
      if (!roomId || !emoji) return
      socket.to(roomId).emit('game:reaction', { childId: d.childId, emoji })
    })

    listen(socket, 'game:leave', (payload) => {
      const roomId = myRoom(payload)
      if (!roomId) return
      socket.to(roomId).emit('game:opponent-left')
      socket.leave(roomId)
      rooms.delete(roomId)
    })

    // Tell the other player of any game in progress that this one dropped
    // (app killed, network lost). It has to be 'disconnecting': by the time
    // 'disconnect' fires socket.io v4 has already emptied socket.rooms, so the
    // loop that used to live there never found a room and the friend was left
    // waiting on a turn that would never come.
    socket.on('disconnecting', () => {
      for (const roomId of socket.rooms) {
        if (!rooms.has(roomId)) continue
        socket.to(roomId).emit('game:opponent-left')
        rooms.delete(roomId)
      }
    })

    socket.on('disconnect', () => {
      removeOnline(d.childId, socket.id)
      dropInvites(socket.id)
      void nudgeFriends(io, d.childId)
    })
  })
}
