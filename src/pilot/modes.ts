// Which pypilot mode stands for which key. pypilot reports its modes apart
// from engaged/standby: compass, gps (heading modes), nav (the route), wind
// and true wind.

export type Family = 'auto' | 'wind' | 'route'

const KNOWN: Record<string, Family> = {
  compass: 'auto',
  gps: 'auto',
  nav: 'route',
  wind: 'wind',
  'true wind': 'wind'
}

// The kind of a mode. Unknown modes count as heading modes, the safe guess
// for what the head shows.
export function familyOf(mode: string | null): Family | undefined {
  if (mode === null) return undefined
  return KNOWN[mode.toLowerCase()]
}

export const isTrueWind = (mode: string | null): boolean => mode !== null && /true/i.test(mode)

export interface Choice {
  family: Family
  // the setting for the wind modes
  windMode?: 'apparent' | 'true' | 'keep'
}

// The pypilot mode to engage for a key. Auto is always compass: gps has the
// Track key, pressed without a route. For wind the setting decides; keep
// stays in the wind mode pypilot is in.
export function chooseMode(c: Choice, current: string | null): string {
  if (c.family === 'auto') return 'compass'
  if (c.family === 'wind') {
    const want = c.windMode ?? 'apparent'
    if (want === 'keep' && current !== null && familyOf(current) === 'wind') return current
    return want === 'true' ? 'true wind' : 'wind'
  }
  return 'nav'
}
