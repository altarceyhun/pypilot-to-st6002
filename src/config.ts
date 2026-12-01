// The plugin's settings, grouped for the Admin UI. The plugin works on one
// flat object (Config); readConfig() takes the groups, and also a flat or
// older configuration.

import { Type, type Static } from 'typebox'

// A fixed set of strings, as `enum`: the Admin UI's form draws that as a
// drop-down, while a union of literals (anyOf/const) comes out as a text box.
function choice<const T extends readonly string[]>(values: T, opts: Record<string, unknown>) {
  return Type.Unsafe<T[number]>({ type: 'string', enum: [...values], ...opts })
}

// Shown above the settings in the Admin UI.
export const BEST_PRACTICE = [
  'This plugin lets a Raymarine ST6002 pilot head (or ST7002, ST8002) control pypilot. The head is on SeaTalk1 and reaches NMEA 2000 through a Raymarine SeaTalk-STNG converter. The plugin talks to pypilot directly.',
  'Using it together with pypilot-to-axiom (for an Axiom plotter or p70s):',
  '1. Both plugins can run at the same time. This one is for the ST6002, pypilot-to-axiom is for the Axiom / p70s.',
  '2. Each plugin needs its own NMEA 2000 address and unique number. Keep the defaults: 205 / 1851205 here, 204 / 1851204 in pypilot-to-axiom. Never give both the same value.',
  '3. Enter the same pypilot address (IP and port) in both plugins.',
  '4. Choose the same "Auto key" and "Wind key" modes in both plugins, so every head does the same thing.',
  '5. The rudder angle and a lost Go-To are handled by pypilot-to-axiom, not here. Without it, pypilot keeps the last bearing when a Go-To is stopped.',
  '6. Turn off signalk-raymarine-pilot-bridge: it would get in the way.',
  '7. Try every key at anchor first, and keep another way to stop the pilot within reach.'
].join('\n')

const pypilotHost = Type.String({
  title: 'pypilot address',
  description: 'IP address or name of the computer pypilot runs on. "localhost" if it runs on this one.',
  default: 'localhost'
})

const pypilotPort = Type.Number({
  title: 'pypilot port',
  description: 'pypilot listens on 23322. Change it only if you changed it in pypilot.',
  default: 23322,
  minimum: 1,
  maximum: 65535
})

const headingMode = choice(['compass', 'gps', 'keep'] as const, {
  title: 'Auto key: pypilot mode',
  description:
    'What pypilot holds when you press Auto. compass: the compass heading (the usual choice). gps: the course over ground (does nothing useful at anchor). keep: stay in compass or gps, whichever pypilot is in now. (Track without a Go-To always switches between gps and compass.)',
  default: 'compass'
})

const windMode = choice(['apparent', 'true', 'keep'] as const, {
  title: 'Wind key: pypilot mode',
  description:
    'What pypilot holds when you press Standby and Auto together (wind vane). apparent: the apparent wind angle (pypilot "wind"). true: the true wind angle (pypilot "true wind"). keep: stay in whichever of the two pypilot is in now.',
  default: 'apparent'
})

const canInterface = Type.String({ title: 'CAN interface', description: 'The NMEA 2000 connection of this computer.', default: 'can0' })

const preferredAddress = Type.Number({
  title: 'NMEA 2000 address',
  description: 'The address this plugin uses on NMEA 2000. Keep 205, and do not use the same address as pypilot-to-axiom (204).',
  default: 205,
  minimum: 0,
  maximum: 251
})

const uniqueNumber = Type.Number({
  title: 'Unique number',
  description: 'Identifies this plugin on NMEA 2000. Keep it different from pypilot-to-axiom, and do not change it once set.',
  default: 1851205,
  minimum: 0,
  maximum: 2097151
})

// Every setting, flat, as the plugin uses them.
export const FlatSchema = Type.Object({
  pypilotHost,
  pypilotPort,
  headingMode,
  windMode,
  canInterface,
  preferredAddress,
  uniqueNumber
})
export type Config = Static<typeof FlatSchema>

export const GROUPS = {
  pypilot: ['pypilotHost', 'pypilotPort'],
  keys: ['headingMode', 'windMode'],
  nmea2000: ['canInterface', 'preferredAddress', 'uniqueNumber']
} as const

// What the Admin UI shows: the settings in groups.
export const ConfigSchema = Type.Object(
  {
    pypilot: Type.Object({ pypilotHost, pypilotPort }, { title: 'pypilot' }),
    keys: Type.Object({ headingMode, windMode }, { title: 'Pilot keys: what pypilot does' }),
    nmea2000: Type.Object({ canInterface, preferredAddress, uniqueNumber }, { title: 'NMEA 2000' })
  },
  { description: BEST_PRACTICE }
)

export const defaults: Config = {
  pypilotHost: 'localhost',
  pypilotPort: 23322,
  headingMode: 'compass',
  windMode: 'apparent',
  canInterface: 'can0',
  preferredAddress: 205,
  uniqueNumber: 1851205
}

const KEYS = new Set(Object.keys(defaults))

// The saved configuration over the defaults: the groups, a flat one, or
// one from an older version with other group names. Settings the plugin no
// longer has are left out.
export function readConfig(saved: unknown): Config {
  const out: Record<string, unknown> = { ...defaults }
  const take = (o: unknown) => {
    if (!o || typeof o !== 'object') return
    for (const [k, v] of Object.entries(o)) if (KEYS.has(k) && v !== undefined) out[k] = v
  }
  take(saved)
  if (saved && typeof saved === 'object') {
    for (const v of Object.values(saved)) if (v && typeof v === 'object' && !Array.isArray(v)) take(v)
  }
  return out as Config
}

// Whether a saved configuration is not in the current groups, so it should
// be saved again.
export function needsRegrouping(saved: unknown): boolean {
  if (!saved || typeof saved !== 'object') return false
  const keys = Object.keys(saved)
  return keys.length > 0 && keys.some((k) => !(k in GROUPS))
}

// A flat configuration in groups, as the Admin UI saves it.
export function groupConfig(c: Partial<Config>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [g, keys] of Object.entries(GROUPS)) {
    out[g] = {}
    for (const k of keys) if (k in c) out[g][k] = (c as Record<string, unknown>)[k]
  }
  return out
}
