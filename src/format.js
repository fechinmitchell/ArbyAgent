export const euro = (cents) => `${cents < 0 ? '-' : ''}€${(Math.abs(cents) / 100).toFixed(2)}`
export const percent = (fraction) => `${(fraction * 100).toFixed(1)}%`

export const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function when(ms, now) {
  const day = (t) => new Date(t).toDateString()
  if (day(ms) === day(now)) return `Today ${clock(ms)}`
  if (day(ms) === day(now + 24 * 3600_000)) return `Tomorrow ${clock(ms)}`
  return `${new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${clock(ms)}`
}
