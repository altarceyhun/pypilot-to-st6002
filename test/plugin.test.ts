import { describe, expect, it } from 'vitest'
import plugin, { ConfigSchema } from '../src/index.js'
import { BEST_PRACTICE, FlatSchema, GROUPS, defaults, needsRegrouping, readConfig } from '../src/config.js'

type Prop = { type?: string; enum?: string[]; default?: unknown; title?: string; properties?: Record<string, Prop>; required?: string[] }

describe('plugin', () => {
  it('is its own plugin, apart from pypilot-to-axiom', () => {
    const p = plugin({})
    expect(p.id).toBe('pypilot-to-st6002')
    expect(p.name).toContain('ST6002')
  })
})

describe('settings', () => {
  const groups = ConfigSchema.properties as Record<string, Prop>
  const flat = FlatSchema.properties as Record<string, Prop>
  it('every setting in one titled group, with a default', () => {
    const inGroups = Object.values(groups).flatMap((g) => Object.keys(g.properties!))
    expect(inGroups.sort()).toEqual(Object.keys(flat).sort())
    expect(Object.values(GROUPS).flat().sort()).toEqual(Object.keys(flat).sort())
    expect(Object.keys(defaults).sort()).toEqual(Object.keys(flat).sort())
    for (const g of Object.values(groups)) expect(g.title).toBeTruthy()
  })
  it('a node of its own, not the pilot address of pypilot-to-axiom', () => {
    expect(defaults.preferredAddress).not.toBe(204)
    expect(defaults.uniqueNumber).not.toBe(1851204)
  })
  it('reads the groups, and an older configuration, dropping what is gone', () => {
    const c = readConfig({ nmea2000: { preferredAddress: 210 }, keys: { windMode: 'true' }, seatalk1Heads: true }) as Record<string, unknown>
    expect(c).toMatchObject({ preferredAddress: 210, windMode: 'true', canInterface: 'can0' })
    expect('seatalk1Heads' in c).toBe(false)
    const old = { general: { autopilotDevice: '', targetReference: 'true' }, modes: { headingMode: 'gps', windMode: 'true', modeMap: '' }, nmea2000: { uniqueNumber: 7 } }
    expect(readConfig(old)).toMatchObject({ windMode: 'true', uniqueNumber: 7 })
    expect(readConfig(old)).not.toHaveProperty('headingMode')
    expect(needsRegrouping(old)).toBe(true)
    expect(needsRegrouping({ pypilot: {}, keys: {} })).toBe(false)
  })
  it('shows the best practice above the settings, in plain words', () => {
    expect((ConfigSchema as Prop & { description?: string }).description).toBe(BEST_PRACTICE)
    expect(BEST_PRACTICE).toContain('pypilot-to-axiom')
    expect(JSON.stringify(ConfigSchema)).not.toMatch(/V2|EV-1|NAC/)
    expect(defaults).toMatchObject({ pypilotHost: 'localhost', pypilotPort: 23322 })
  })
})
