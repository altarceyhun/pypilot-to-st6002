// −1&+1 on the route: the next waypoint, as Freeboard's skip does it (the
// next point, then the leg from the boat).

import { describe, expect, it, vi } from 'vitest'
import { Bridge, type Navigation, type Pilot, type PilotStatus } from '../src/pilot/bridge.js'
import { navigation as withPypilot } from '../src/pilot/index.js'

// heading and rudder, which come from pypilot, play no part here
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
const navigation = (app: any) => withPypilot(app, { fresh: () => undefined })

const ROUTE: PilotStatus = { state: 'route', engaged: true, target: 1, mode: 'nav' }
const flush = () => new Promise((r) => setTimeout(r, 0))

function setup(status: PilotStatus) {
  const box = { status, point: 'A' as string | undefined }
  const logs: string[] = []
  const adjust = vi.fn(async () => {})
  const pilot: Pilot = { status: async () => box.status, setState: async () => {}, disengage: async () => {}, adjust, tack: async () => {} }
  const nextWaypoint = vi.fn(async () => {
    box.point += '+'
  })
  const nav: Navigation = {
    headingTrue: () => undefined,
    headingMagnetic: () => 1,
    variation: () => 0,
    windAngleApparent: () => undefined,
    nextPoint: () => box.point,
    nextWaypoint
  }
  const log = (m: string) => void logs.push(m)
  const bridge = new Bridge({ send: () => {}, address: () => 205 }, pilot, nav, { targetReference: 'true', log, error: log })
  return { bridge, box, logs, adjust, nextWaypoint }
}

describe('−1 & +1 together', () => {
  it('on the route: the next waypoint, once for presses close together', async () => {
    const t = setup(ROUTE)
    await t.bridge.poll(1000)
    t.bridge.keyCommand(115, 0x2e, 10_000)
    await flush()
    t.bridge.keyCommand(115, 0x2e, 12_000)
    await flush()
    expect(t.nextWaypoint).toHaveBeenCalledTimes(1)
    t.bridge.keyCommand(115, 0x2e, Date.now() + 20_000)
    await flush()
    expect(t.nextWaypoint).toHaveBeenCalledTimes(2)
    expect(t.adjust).not.toHaveBeenCalled()
  })

  it('nothing for −10 & +10 together', async () => {
    const t = setup(ROUTE)
    await t.bridge.poll(1000)
    t.bridge.keyCommand(115, 0x28, 10_000)
    await flush()
    expect(t.nextWaypoint).not.toHaveBeenCalled()
  })

  it('not just after the plotter itself went on to the next waypoint', async () => {
    const t = setup(ROUTE)
    await t.bridge.poll(1000)
    t.box.point = 'B'
    t.bridge.keyCommand(115, 0x2e, 11_000) // not polled yet
    await flush()
    expect(t.nextWaypoint).not.toHaveBeenCalled()
    t.bridge.keyCommand(115, 0x2e, 17_000)
    await flush()
    expect(t.nextWaypoint).toHaveBeenCalledTimes(1)
  })

  it('nothing in standby, Auto, wind or gps', async () => {
    for (const s of [
      { state: 'standby', engaged: false, target: null },
      { state: 'auto', engaged: true, target: 1, mode: 'compass' },
      { state: 'wind', engaged: true, target: 1, mode: 'wind' },
      { state: 'auto', engaged: true, target: 1, mode: 'gps' }
    ]) {
      const t = setup(s)
      await t.bridge.poll(1000)
      t.bridge.keyCommand(115, 0x2e, 10_000)
      await flush()
      expect(t.nextWaypoint).not.toHaveBeenCalled()
      expect(t.logs.at(-1)).toMatch(/refused/)
    }
  })
})

describe('the Signal K course', () => {
  function app(course: unknown) {
    const calls: unknown[] = []
    return {
      calls,
      getSelfPath: () => undefined,
      getCourse: async () => course,
      activateRoute: async (r: unknown) => void calls.push(r),
      restartCourse: async () => void calls.push('restart')
    }
  }
  const route = (pointIndex: number) => ({ arrivalCircle: 100, activeRoute: { href: '/resources/routes/x', reverse: false, pointIndex, pointTotal: 15 } })

  it('goes to the next point, then starts the leg at the boat', async () => {
    const a = app(route(5))
    await navigation(a).nextWaypoint!()
    expect(a.calls).toEqual([{ href: '/resources/routes/x', reverse: false, pointIndex: 6, arrivalCircle: 100 }, 'restart'])
  })

  it('changes nothing at the last point or without a route', async () => {
    const last = app(route(14))
    await expect(navigation(last).nextWaypoint!()).rejects.toThrow(/last/)
    const none = app({ arrivalCircle: 100, activeRoute: null })
    await expect(navigation(none).nextWaypoint!()).rejects.toThrow(/no active route/)
    expect([...last.calls, ...none.calls]).toEqual([])
  })
})

describe('the destination', () => {
  // 19 Dec 2026: cleared in the Course API, but the source priorities kept
  // the plotter's last position in the data model
  it('is the Course API\'s, not the one left in the data model', async () => {
    const at = { latitude: 10.2, longitude: -20.2 }
    let nextPoint: unknown = { position: at }
    const nav = navigation({ getSelfPath: (p: string) => (p.endsWith('nextPoint.position') ? { value: at } : undefined), getCourse: async () => ({ activeRoute: null, nextPoint }) })
    await nav.refresh!()
    expect(nav.hasDestination!()).toBe(true)
    const point = nav.nextPoint!()
    expect(point).toBeDefined()
    nextPoint = null
    await nav.refresh!()
    expect(nav.hasDestination!()).toBe(false)
    expect(nav.nextPoint!()).toBeUndefined()
  })

  it('from the data model on a server without getCourse', async () => {
    const nav = navigation({ getSelfPath: (p: string) => (p.endsWith('nextPoint.position') ? { value: { latitude: 1, longitude: 2 } } : undefined) })
    await nav.refresh!()
    expect(nav.hasDestination!()).toBe(true)
  })
})
