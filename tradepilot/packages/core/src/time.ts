/** IST helpers. Timestamps are UTC epoch ms (stored as UTC ISO-8601); sessions are IST. */
export const IST_OFFSET_MS = 330 * 60_000

export interface IstParts {
  /** IST calendar date, YYYY-MM-DD. */
  date: string
  /** IST month, YYYY-MM. */
  month: string
  /** Minutes since IST midnight. */
  minute: number
}

export function ist(utcMs: number): IstParts {
  const d = new Date(utcMs + IST_OFFSET_MS)
  const date = d.toISOString().slice(0, 10)
  return { date, month: date.slice(0, 7), minute: d.getUTCHours() * 60 + d.getUTCMinutes() }
}

/** "09:35" -> 575 */
export function hhmm(text: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text)
  if (!m) throw new Error(`Not a time: ${text}`)
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) throw new Error(`Not a time: ${text}`)
  return h * 60 + min
}

export function minuteText(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

/** UTC ms for an IST wall-clock time on an IST date. */
export function istToUtcMs(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+05:30`)
}
