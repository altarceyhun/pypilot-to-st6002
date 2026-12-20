import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { Bridge, type Navigation, type Pilot, type PilotStatus } from '../src/pilot/bridge.js'
import type { N2kMessage, OutMessage } from '../src/n2k/n2k.js'
import { PGN, decodeKeystroke } from '../src/n2k/raymarine.js'
import { headingRudderDatagram, keyAction, pilotStatusDatagram, St1Mode, windVaneDatagram } from '../src/n2k/seatalk1.js'

const DEG = Math.PI / 180
const flush = () => new Promise((r) => setTimeout(r, 0))

// Fast-packet 126720 messages from a candump -L recording.
function recorded(file: string): { t: number; src: number; data: Uint8Array }[] {
  const out: { t: number; src: number; data: Uint8Array }[] = []
  const partial = new Map<string, { len: number; d: number[]; t: number }>()
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\(([\d.]+)\) \S+ ([0-9A-F]{8})#([0-9A-F]*)/)
    if (!m) continue
    const b = Buffer.from(m[3], 'hex')
    const id = m[2]
    if ((b[0] & 0x1f) === 0) partial.set(id, { len: b[1], d: [...b.subarray(2)], t: +m[1] })
    else partial.get(id)?.d.push(...b.subarray(1))
    const p = partial.get(id)
    if (p && p.d.length >= p.len) {
      out.push({ t: p.t, src: parseInt(id.slice(6), 16), data: Uint8Array.from(p.d.slice(0, p.len)) })
      partial.delete(id)
    }
  }
  return out
}

function key(code: number, src = 115): N2kMessage {
  return { pgn: PGN.seatalk, src, dst: 255, prio: 7, data: Uint8Array.from([0x3b, 0x9f, 0xf0, 0x81, 0x86, 0x41, code, code ^ 0xff, 0x00]) }
}

function setup(status: PilotStatus | undefined, destination?: boolean) {
  const sent: OutMessage[] = []
  const logs: string[] = []
  const bus = { send: (m: OutMessage) => sent.push(m), address: () => 205 }
  const pilot: Pilot & { calls: string[] } = {
    calls: [],
    status: vi.fn(async () => status),
    setState: vi.fn(async (s: string) => void pilot.calls.push(`state ${s}`)),
    disengage: vi.fn(async () => void pilot.calls.push('disengage')),
    adjust: vi.fn(async (r: number) => void pilot.calls.push(`adjust ${Math.floor(r / DEG)}`)),
    tack: vi.fn(async (d: string) => void pilot.calls.push(`tack ${d}`)),
    setMode: vi.fn(async (m: string) => void pilot.calls.push(`mode ${m}`))
  }
  const nav: Navigation = {
    hasDestination: () => destination,
    headingTrue: () => undefined,
    headingMagnetic: () => 136 * DEG,
    variation: () => 0,
    windAngleApparent: () => 40 * DEG,
    rudderAngle: () => -3 * DEG
  }
  const bridge = new Bridge(bus, pilot, nav, {
    targetReference: 'magnetic',
    log: (m) => logs.push(m),
    error: (m) => logs.push(m)
  })
  return { bridge, sent, pilot, logs }
}

describe('ST6002 recording', () => {
  it('has the keys in the order pressed', () => {
    const keys = recorded('test/fixtures/st6002-keys.log')
      .filter((m) => m.src === 115)
      .map((m) => decodeKeystroke(m.data))
      .filter((k) => k !== undefined)
    expect(keys).toEqual([0x80, 0x84, 0x81, 0x84, 0x82, 0x84, 0x83, 0x84, 0x02, 0x2e])
    expect(keys.map((k) => keyAction(k!))).toEqual([
      { kind: 'adjust', degrees: -1 },
      undefined,
      { kind: 'adjust', degrees: 1 },
      undefined,
      { kind: 'adjust', degrees: -10 },
      undefined,
      { kind: 'adjust', degrees: 10 },
      undefined,
      { kind: 'standby' },
      { kind: 'nextWaypoint' }
    ])
  })
})

describe('pilot status datagram 0x84', () => {
  it('encodes heading, course, mode and rudder as Knauf lists them', () => {
    // sent at anchor; the ST6002 showed it
    expect(pilotStatusDatagram({ heading: 136, course: 136, mode: St1Mode.standby, rudder: -1 })).toEqual([
      0x84, 0x16, 0x57, 0x5c, 0x00, 0x00, 0xff, 0x00, 0x08
    ])
    expect(pilotStatusDatagram({ heading: 135, course: 135, mode: 0, rudder: -1 })[1]).toBe(0x56)
  })
  it('decodes back to the same values all round the compass', () => {
    for (let h = 0; h < 360; h++) {
      const c = (h * 7) % 360
      const [, b1, vw, xy, z, , rr] = pilotStatusDatagram({ heading: h, course: c, mode: St1Mode.vane, rudder: 12 })
      const u = b1 >> 4
      expect((u & 3) * 90 + (vw & 0x3f) * 2 + (u & 0xc ? 1 : 0)).toBe(h)
      expect((vw >> 6) * 90 + xy / 2).toBe(c)
      expect(z).toBe(St1Mode.vane)
      expect(rr).toBe(12)
    }
  })
  it('goes out with the status while there is a pilot, wrapped for the converter', async () => {
    const { bridge, sent } = setup({ state: 'auto', engaged: true, target: 140 * DEG })
    await bridge.poll()
    bridge.sendStatus()
    const st1 = sent.filter((m) => m.pgn === PGN.seatalk && m.data[4] === 0x84)
    expect(st1).toHaveLength(1)
    expect(st1[0].data.slice(0, 4)).toEqual([0x3b, 0x9f, 0xf0, 0x81])
    expect(st1[0].data[8]).toBe(St1Mode.auto)
    expect(st1[0].data[10]).toBe(0xfd)
  })
  it('is not sent without a pilot', async () => {
    const { bridge, sent } = setup(undefined)
    await bridge.poll()
    bridge.sendStatus()
    expect(sent.some((m) => m.pgn === PGN.seatalk && m.data[4] === 0x84)).toBe(false)
  })
})

describe('keys from a SeaTalk1 head', () => {
  it('Auto engages, Standby disengages', async () => {
    const { bridge, pilot } = setup({ state: 'standby', engaged: false, target: null })
    await bridge.poll()
    bridge.handle(key(0x01))
    await flush()
    bridge.handle(key(0x02))
    await flush()
    expect(pilot.calls).toEqual(['state auto', 'disengage'])
  })

  it('Standby+Auto is wind vane; the tack keys tack while engaged', async () => {
    const { bridge, pilot } = setup({ state: 'wind', engaged: true, target: 40 * DEG })
    await bridge.poll()
    bridge.handle(key(0x23))
    bridge.handle(key(0x21))
    await flush()
    bridge.handle(key(0x22, 116))
    await flush()
    expect(pilot.calls).toEqual(['tack port', 'tack starboard'])
  })

  it('Track without a destination: gps, then back to compass', async () => {
    for (const [status, want] of [
      [{ state: 'standby', engaged: false, target: null }, 'mode gps'],
      [{ state: 'auto', engaged: true, target: 140 * DEG, mode: 'compass' }, 'mode gps'],
      [{ state: 'auto', engaged: true, target: 140 * DEG, mode: 'gps' }, 'mode compass']
    ] as const) {
      const { bridge, pilot } = setup(status as PilotStatus, want === 'mode compass' ? undefined : false)
      await bridge.poll()
      bridge.handle(key(0x03))
      await flush()
      expect(pilot.calls).toEqual([want])
    }
  })

  it('Auto leaves gps mode, and does nothing in compass', async () => {
    for (const [mode, want] of [['gps', ['state auto']], ['compass', []]] as const) {
      const { bridge, pilot } = setup({ state: 'auto', engaged: true, target: 140 * DEG, mode })
      await bridge.poll()
      bridge.handle(key(0x01))
      await flush()
      expect(pilot.calls).toEqual(want)
    }
  })

  it('Track with a destination steers to it', async () => {
    for (const destination of [true]) {
      const { bridge, pilot } = setup({ state: 'auto', engaged: true, target: 140 * DEG, mode: 'gps' }, destination)
      await bridge.poll()
      bridge.handle(key(0x03))
      await flush()
      expect(pilot.calls).toEqual(['state route'])
    }
  })

  it('±1/±10 adjust in Auto and show the new course at once', async () => {
    const { bridge, pilot, sent } = setup({ state: 'auto', engaged: true, target: 140 * DEG })
    await bridge.poll()
    bridge.handle(key(0x80)) // −1
    await flush()
    bridge.handle(key(0x83)) // +10
    await flush()
    expect(pilot.calls).toEqual(['adjust -1', 'adjust 10'])
    const course = sent.filter((m) => m.pgn === PGN.seatalk && m.data[4] === 0x84).map((m) => (m.data[6] >> 6) * 90 + m.data[7] / 2)
    expect(course).toEqual([139, 149])
  })

  it('in wind vane mode +1 turns to starboard: the signed angle gets smaller', async () => {
    const { bridge, pilot, sent } = setup({ state: 'wind', engaged: true, target: 40 * DEG })
    await bridge.poll()
    bridge.sendStatus()
    bridge.handle(key(0x81))
    await flush()
    expect(pilot.calls).toEqual(['adjust 1'])
    // 1° to starboard of the lock at once: YY = −2 half degrees
    const vane = sent.filter((m) => m.pgn === PGN.seatalk && m.data[4] === 0x7f).at(-1)!
    expect([...vane.data.slice(4)]).toEqual([0x7f, 0x51, 0xfe, 0xfe])
  })

  it('never adjusts a pilot in standby or on the route', async () => {
    for (const s of [
      { state: 'standby', engaged: false, target: null },
      { state: 'route', engaged: true, target: 1 }
    ]) {
      const { bridge, pilot } = setup(s)
      await bridge.poll()
      bridge.handle(key(0x81))
      bridge.handle(key(0x07))
      await flush()
      expect(pilot.calls).toEqual([])
    }
  })

  it('takes one press once: a repeat within 300 ms, or the same press in both code sets', async () => {
    const { bridge, pilot } = setup({ state: 'auto', engaged: true, target: 140 * DEG })
    await bridge.poll()
    bridge.keyCommand(115, 0x81, 1000)
    bridge.keyCommand(115, 0x81, 1100)
    bridge.keyCommand(115, 0x07, 1200)
    bridge.keyCommand(115, 0x81, 2000)
    await flush()
    expect(pilot.calls).toEqual(['adjust 1', 'adjust 1'])
  })

  it('refuses keys without a pilot; ignores key release', async () => {
    for (const status of [undefined, { state: 'off-line', engaged: false, target: null }]) {
      const { bridge, pilot } = setup(status as PilotStatus | undefined)
      await bridge.poll()
      bridge.handle(key(0x01))
      bridge.handle(key(0x84))
      await flush()
      expect(pilot.calls).toEqual([])
    }
  })
})

describe('ST6002 in Auto (recording)', () => {
  it('sends the Knauf codes, and the bridge steers by them', async () => {
    const keys = recorded('test/fixtures/st6002-auto.log')
      .filter((m) => m.src === 115)
      .map((m) => decodeKeystroke(m.data))
      .filter((k) => k !== undefined)
    expect(keys).toEqual([0x01, 0x07, 0x08, 0x05, 0x06, 0x02])
    const { bridge, pilot } = setup({ state: 'auto', engaged: true, target: 135 * DEG })
    await bridge.poll()
    keys.slice(1).forEach((k, i) => bridge.keyCommand(115, k!, 1000 * (i + 1)))
    await flush()
    expect(pilot.calls).toEqual(['adjust 1', 'adjust 10', 'adjust -1', 'adjust -10', 'disengage'])
  })
})

describe('rudder bar in standby (S3 recording)', () => {
  it('the S3 sends 0x40 above the standby mode', () => {
    const st1 = recorded('test/fixtures/s3-standby.log').filter((m) => m.data[2] === 0xf0 && m.data[3] === 0x81 && m.data[4] === 0x84)
    expect(st1.length).toBeGreaterThan(10)
    for (const m of st1) expect(m.data[8]).toBe(0x40)
  })
  it('the bridge sets it in standby with a rudder angle, not in Auto', async () => {
    for (const [status, z] of [
      [{ state: 'standby', engaged: false, target: null }, 0x40],
      [{ state: 'auto', engaged: true, target: 140 * DEG }, St1Mode.auto],
      [{ state: 'wind', engaged: true, target: -40 * DEG }, 0x06]
    ] as const) {
      const { bridge, sent } = setup(status as PilotStatus)
      await bridge.poll()
      bridge.sendStatus()
      expect(sent.find((m) => m.pgn === PGN.seatalk && m.data[4] === 0x84)!.data[8]).toBe(z)
    }
    expect(pilotStatusDatagram({ heading: 1, course: 1, mode: St1Mode.standby, rudder: undefined })[4]).toBe(0)
  })
})

describe('heading and rudder datagram 0x9C', () => {
  it('matches what the S3 sent', () => {
    // S3: 84 16 a4 … heading 162°, rudder 0x4c; its 9C: 9c 11 24 4c
    expect(headingRudderDatagram(162, 76)).toEqual([0x9c, 0x11, 0x24, 0x4c])
    expect(headingRudderDatagram(163, -2)).toEqual([0x9c, 0x51, 0x24, 0xfe])
  })
  it('goes out with the heading while there is a pilot and a rudder angle', async () => {
    const { bridge, sent } = setup({ state: 'standby', engaged: false, target: null })
    await bridge.poll()
    bridge.sendRudder()
    const m = sent.find((x) => x.pgn === PGN.seatalk && x.data[4] === 0x9c)!
    expect(m.data).toEqual([0x3b, 0x9f, 0xf0, 0x81, 0x9c, 0x11, 0x17, 0xfd])
    const none = setup(undefined)
    await none.bridge.poll()
    none.bridge.sendRudder()
    expect(none.sent).toEqual([])
  })
})

describe('wind vane page (S3 recording)', () => {
  const st1 = recorded('test/fixtures/s3-vane.log').filter((m) => m.data[2] === 0xf0 && m.data[3] === 0x81)
  it('the S3 sends mode 06 and 7F datagrams in wind vane mode', () => {
    expect(st1.some((m) => m.data[4] === 0x84 && m.data[8] === 0x06)).toBe(true)
    expect(st1.filter((m) => m.data[4] === 0x7f).length).toBeGreaterThan(5)
  })
  it('the bridge sends 7F in wind vane mode only', async () => {
    for (const [status, has7f] of [
      [{ state: 'wind', engaged: true, target: -40 * DEG }, true],
      [{ state: 'auto', engaged: true, target: 140 * DEG }, false],
      [{ state: 'standby', engaged: false, target: null }, false]
    ] as const) {
      const { bridge, sent } = setup(status as PilotStatus)
      await bridge.poll()
      bridge.sendStatus()
      const vane = sent.find((m) => m.pgn === PGN.seatalk && m.data[4] === 0x7f)
      expect(!!vane).toBe(has7f)
      if (vane) expect(vane.data[5] & 0x0f).toBe(0x01)
    }
  })
  it('in wind vane mode 7F carries the change of the angle held since the lock', async () => {
    const status = { state: 'wind', engaged: true, target: 50 * DEG } as PilotStatus
    const { bridge, sent } = setup(status)
    await bridge.poll()
    bridge.sendStatus()
    const vane = () => [...sent.filter((m) => m.pgn === PGN.seatalk && m.data[4] === 0x7f).at(-1)!.data.slice(4)]
    expect(vane()).toEqual([0x7f, 0xa1, 0, 0])
    const d = sent.find((m) => m.pgn === PGN.seatalk && m.data[4] === 0x84)!.data.slice(4)
    expect((d[2] >> 6) * 90 + d[3] / 2).toBe(136)
    // the pilot now holds 40: 10° to port of the lock, YY = −20
    ;(status as { target: number }).target = 40 * DEG
    await bridge.poll()
    bridge.sendStatus()
    expect(vane()).toEqual([0x7f, 0x51, 0xec, 0xec])
  })
  it('7F: negative offsets as signed bytes with the sign bits, clamped', () => {
    expect(windVaneDatagram(-10)).toEqual([0x7f, 0x51, 0xec, 0xec])
    expect(windVaneDatagram(0)).toEqual([0x7f, 0xa1, 0, 0])
    expect(windVaneDatagram(100)).toEqual([0x7f, 0xa1, 127, 127])
    expect(windVaneDatagram(undefined)).toEqual([0x7f, 0xa1, 0, 0])
  })
})

describe('data source query', () => {
  const query = (dst: number): N2kMessage => ({
    pgn: PGN.groupFunction,
    src: 0,
    dst,
    prio: 3,
    data: Uint8Array.from([0x00, 0x00, 0xef, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x05, 0x01, 0x3b, 0x07, 0x03, 0x04, 0x04, 0xf0, 0x05, 0x7c, 0x06, 0x00])
  })

  it('answers the Axiom as the p70 does', () => {
    const { bridge, sent } = setup(undefined)
    bridge.handle(query(205))
    expect(sent).toEqual([{ pgn: PGN.groupFunction, dst: 0, prio: 3, data: [0x02, 0x00, 0xef, 0x01, 0x01, 0x00] }])
  })

  it('answers the MDS query as the SeaTalk-STNG converter does', () => {
    const { bridge, sent } = setup(undefined)
    bridge.handle({
      pgn: PGN.groupFunction,
      src: 0,
      dst: 205,
      prio: 3,
      data: Uint8Array.from([0x00, 0x00, 0xef, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x04, 0x01, 0x3b, 0x07, 0x03, 0x04, 0x04, 0xf0, 0x85, 0x05, 0x00])
    })
    expect(sent).toEqual([{ pgn: PGN.seatalk, dst: 0, prio: 7, data: [0x3b, 0x9f, 0xf0, 0x85, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01] }])
  })

  it('answers MDS sub-command 01 with no data types of its own', () => {
    const { bridge, sent } = setup(undefined)
    bridge.handle({
      pgn: PGN.groupFunction,
      src: 0,
      dst: 205,
      prio: 3,
      data: Uint8Array.from([0x00, 0x00, 0xef, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x04, 0x01, 0x3b, 0x07, 0x03, 0x04, 0x04, 0xf0, 0x85, 0x05, 0x01])
    })
    expect(sent.map((m) => m.data)).toEqual([[0x3b, 0x9f, 0xf0, 0x85, 0x01, 0x00, 0x00, 0x00]])
  })

  it('has no sources of any data type', () => {
    const { bridge, sent } = setup(undefined)
    bridge.handle({
      pgn: PGN.groupFunction,
      src: 0,
      dst: 205,
      prio: 3,
      data: Uint8Array.from([0x00, 0x00, 0xef, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x05, 0x01, 0x3b, 0x07, 0x03, 0x04, 0x04, 0xf0, 0x85, 0x05, 0x08, 0x07, 0x04])
    })
    expect(sent.map((m) => m.data)).toEqual([[0x3b, 0x9f, 0xf0, 0x85, 0x08, 0x00, 0x00, 0x04, 0xff]])
  })

  it('acknowledges a source selection as the converter does', () => {
    const { bridge, sent } = setup(undefined)
    const select = [0x3b, 0x9f, 0xf0, 0x85, 0x05, 0x00, 0x00, 0x51, 0x6b, 0x04, 0x03, 0x00, 0x1e, 0x00, 0xff, 0xfe, 0x4e, 0x00, 0x01, 0x01, 0x09, 0x04]
    bridge.handle({ pgn: PGN.seatalk, src: 0, dst: 205, prio: 7, data: Uint8Array.from(select) })
    bridge.handle({ pgn: PGN.seatalk, src: 0, dst: 204, prio: 7, data: Uint8Array.from(select) })
    expect(sent).toEqual([{ pgn: PGN.seatalk, dst: 0, prio: 7, data: [0x3b, 0x9f, 0xf0, 0x85, 0x06, 0x00, 0x00, 0x51, 0x6b, 0x04, 0x00, 0x00] }])
  })

  it('leaves a query for another device alone', () => {
    const { bridge, sent } = setup(undefined)
    bridge.handle(query(204))
    expect(sent).toEqual([])
  })
})
