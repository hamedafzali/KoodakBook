/* Which files the admin panel may put under /uploads. That folder is public
 * and served from the app's own address, so an HTML or SVG file in it would run
 * as part of the site: only the formats below are stored, and the extension
 * (which decides the served type) is always one of ours. */
const TYPES = new Map<string, Map<string, string[]>>(Object.entries({
  audio: {
    '.mp3': ['audio/mpeg', 'audio/mp3'], '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave'], '.ogg': ['audio/ogg'],
    '.m4a': ['audio/mp4', 'audio/x-m4a', 'audio/aac'], '.webm': ['audio/webm'],
  },
  images: { '.jpg': ['image/jpeg'], '.jpeg': [], '.png': ['image/png'], '.webp': ['image/webp'], '.gif': ['image/gif'] },
  pdfs: { '.pdf': ['application/pdf'] },
}).map(([type, formats]) => [type, new Map<string, string[]>(Object.entries(formats))]))

export const UPLOAD_TYPES = [...TYPES.keys()]

/** The extension to store a file under, or null when it isn't allowed. A name
 *  without one (the panel's in-browser recordings) goes by its declared type. */
export function uploadExtension(type: string, filename: string, mimetype: string): string | null {
  const allowed = TYPES.get(type)
  if (!allowed) return null
  const ext = /\.[^./\\]*$/.exec(filename)?.[0].toLowerCase()
  if (ext) return allowed.has(ext) ? ext : null
  const mime = mimetype.split(';')[0].trim().toLowerCase()
  return [...allowed].find(([, mimes]) => mimes.includes(mime))?.[0] ?? null
}
