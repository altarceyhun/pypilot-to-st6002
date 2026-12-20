// The bridge itself: tells a SeaTalk1 pilot head (ST6002 …) what the pilot
// is doing, and turns the head's keys into pypilot commands. It knows
// nothing of the bus or of HTTP; both come in through the interfaces below,
// so the whole logic runs in tests against recorded frames.

import type { N2kMessage, OutMessage } from '../n2k/n2k.js'
import { PGN, decodeKeystroke, deviceIdentificationMessage, mdsSelectReply, sourceQueryReply } from '../n2k/raymarine.js'
import {
  St1Mode,
  headingRudderMessage,
  keyAction,
  keyFamily,
  pilotStatusMessage,
  windVaneMessage,
  type KeyAction
} from '../n2k/seatalk1.js'

export interface Bus {
  send(msg: OutMessage): void
  // our own address once the claim is done, else undefined
  address(): number | undefined
}

// What the pilot reports.
export interface PilotStatus {
  state: string | null
  engaged: boolean
  // radians; for a heading, true or magnetic as the provider reports it
  target: number | null
  // how this target is referenced, when the provider says so per mode
  // (pypilot: compass magnetic, gps true); else the configured one
  targetReference?: 'true' | 'magnetic'
  // in wind mode: the angle held is apparent (default) or true
  windReference?: 'apparent' | 'true'
  // the provider's own mode name when it reports modes (pypilot: compass,
  // gps, nav, wind, true wind)
  mode?: string | null
}

export interface Pilot {
  status(): Promise<PilotStatus | undefined>
  setState(state: string): Promise<void>
  disengage(): Promise<void>
  adjust(radians: number): Promise<void>
  tack(direction: 'port' | 'starboard'): Promise<void>
  // The destination it steered to is gone: hold the current heading
  // instead. Not used here; pypilot-to-axiom watches the route.
  routeLost?(): Promise<void>
  // Engage in one of the provider's own modes (pypilot gps or compass).
  setMode?(mode: string): Promise<void>
}

// Live boat data: heading and rudder from pypilot, the rest from Signal K.
export interface Navigation {
  // for a source without a magnetic heading
  headingTrue?(): number | undefined
  headingMagnetic(): number | undefined
  variation(): number | undefined
  windAngleApparent(): number | undefined
  // true wind angle, signed like the apparent one
  windAngleTrue?(): number | undefined
  // whether the Course API has a destination; undefined when not known
  hasDestination?(): boolean | undefined
  // read the destination anew, before each poll
  refresh?(): Promise<void>
  // the waypoint steered to, as a string to compare; undefined when none
  nextPoint?(): string | undefined
  // on to the route's next waypoint, the leg starting at the boat
  nextWaypoint?(): Promise<void>
  // radians, + to starboard
  rudderAngle?(): number | undefined
}

export interface BridgeOptions {
  // how the pilot reports a heading target, when it does not say per mode
  targetReference: 'true' | 'magnetic'
  log: (msg: string) => void
  error: (msg: string) => void
}

// The waypoint changed this recently (ms): the key does not move it again, so
// that the key and an arrival at the same moment do not skip one.
const WAYPOINT_QUIET = 5000

const HEADING_STATES = new Set(['auto', 'route'])

const DEG = Math.PI / 180

export function wrapPi(rad: number): number {
  const twoPi = 2 * Math.PI
  let r = ((rad % twoPi) + twoPi) % twoPi
  if (r > Math.PI) r -= twoPi
  return r
}

// Pilot state → the mode the head is shown.
export function st1ModeFor(status: PilotStatus | undefined): number {
  if (!status || !status.engaged) return St1Mode.standby
  switch (status.state) {
    case 'wind':
      return St1Mode.vane
    case 'route':
      return St1Mode.track
    default:
      return St1Mode.auto
  }
}

// The pilot floors the degrees it is given, so a whole number of
// degrees goes out as n + 0.5: +3 → 3.5 → 3, −3 → −2.5 → −3.
export function adjustRadians(wholeDegrees: number): number {
  return (wholeDegrees + 0.5) * DEG
}

export class Bridge {
  private status: PilotStatus | undefined
  private commanded: { kind: 'heading' | 'wind'; value: number; until: number } | undefined
  private timers: NodeJS.Timeout[] = []
  private polling = false
  private queue: Promise<void> = Promise.resolve()
  // the wind angle the pilot locked when wind vane was selected
  private vaneLatch: number | undefined
  // last key taken, to drop the repeats a press comes with
  private lastKey: { src: number; key: number; at: number } | undefined
  private lastPoint: string | undefined
  private pointChanged = -Infinity
  private lastAdjust: { degrees: number; family: string | undefined; at: number } | undefined

  constructor(
    private readonly bus: Bus,
    private readonly pilot: Pilot,
    private readonly nav: Navigation,
    private readonly opts: BridgeOptions
  ) {}

  start(): void {
    this.timers.push(setInterval(() => void this.poll(), 1000))
    this.timers.push(setInterval(() => this.sendStatus(), 1000))
    this.timers.push(setInterval(() => this.sendRudder(), 200))
    this.timers.push(setInterval(() => this.send(deviceIdentificationMessage()), 10000))
    void this.poll()
  }

  stop(): void {
    this.timers.forEach((t) => clearInterval(t))
    this.timers = []
  }

  currentStatus(): PilotStatus | undefined {
    return this.status
  }

  async poll(now = Date.now()): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      await this.nav.refresh?.()
      this.status = await this.pilot.status()
    } catch (e) {
      this.status = undefined
      this.opts.error(`pypilot status: ${String(e)}`)
    } finally {
      this.polling = false
    }
    this.watchPoint(now)
  }

  private send(msg: OutMessage): void {
    if (this.bus.address() === undefined) return
    this.bus.send(msg)
  }

  // Heading and rudder (9C) every 200 ms: the head's rudder bar follows it
  // between the 84s.
  sendRudder(): void {
    if (!this.status) return
    const rudder = this.nav.rudderAngle?.()
    if (rudder === undefined) return
    const heading = this.headingMagnetic()
    this.send(headingRudderMessage(heading === undefined ? undefined : heading / DEG, rudder / DEG))
  }

  // Pilot status (84, and 7F in wind vane mode) once a second. Not sent
  // while pypilot is not connected, so the head shows "No pilot" then.
  sendStatus(now = Date.now()): void {
    if (!this.status) return
    const st1Mode = st1ModeFor(this.status)
    const heading = this.headingMagnetic()
    // in wind vane mode there is no heading held: the head shows the heading
    const course = st1Mode === St1Mode.vane ? undefined : (this.held('heading', now) ?? this.targetMagnetic())
    const rudder = this.nav.rudderAngle?.()
    this.send(
      pilotStatusMessage({
        heading: heading === undefined ? undefined : heading / DEG,
        course: course === undefined ? (heading === undefined ? undefined : heading / DEG) : course / DEG,
        mode: st1Mode,
        rudder: rudder === undefined ? undefined : rudder / DEG,
        rudderBar: st1Mode === St1Mode.standby && rudder !== undefined
      })
    )
    // Without 7F the head stays on the heading page in wind vane mode. As
    // its angle held it shows the apparent wind angle it read when wind vane
    // was selected, plus the offset in 7F. The pilot locks the wind angle of
    // that same moment, so the first angle the pilot reports is taken for
    // the head's and the offset is what ±1/±10 changed since, as an S3 sends
    // it (0 at the lock).
    if (st1Mode === St1Mode.vane) {
      const held = this.held('wind', now) ?? this.targetWind()
      this.vaneLatch ??= held
      const latch = this.vaneLatch
      const offset =
        held === undefined || latch === undefined ? undefined : ((((held - latch) / DEG + 180) % 360) + 360) % 360 - 180
      this.send(windVaneMessage(offset))
    } else this.vaneLatch = undefined
  }

  // Target as the head should see it: magnetic.
  targetMagnetic(): number | undefined {
    const s = this.status
    if (!s || !s.engaged || s.target === null || !HEADING_STATES.has(s.state ?? '')) return undefined
    if ((s.targetReference ?? this.opts.targetReference) === 'magnetic') return s.target
    return s.target - (this.nav.variation() ?? 0)
  }

  headingMagnetic(): number | undefined {
    const m = this.nav.headingMagnetic()
    if (m !== undefined) return m
    const t = this.nav.headingTrue?.()
    return t === undefined ? undefined : t - (this.nav.variation() ?? 0)
  }

  // Signed wind angle the pilot holds.
  targetWind(): number | undefined {
    const s = this.status
    if (!s || !s.engaged || s.state !== 'wind' || s.target === null) return undefined
    return s.target
  }

  // Until the pilot reports the new target (polled once a second, the
  // pilot takes a moment too), keep showing what the head asked for.
  private held(kind: 'heading' | 'wind', now: number): number | undefined {
    const c = this.commanded
    return c && c.kind === kind && now < c.until ? c.value : undefined
  }

  // Entry point for every reassembled message from the bus: the head's key
  // presses come through the converter as 126720 f0 81 86.
  handle(msg: N2kMessage): void {
    if (msg.pgn === PGN.groupFunction) {
      const reply = msg.dst === this.bus.address() ? sourceQueryReply(msg.data, msg.src) : undefined
      if (reply) this.send(reply)
      return
    }
    if (msg.pgn !== PGN.seatalk) return
    if (msg.dst === this.bus.address()) {
      const reply = mdsSelectReply(msg.data, msg.src)
      if (reply) return this.send(reply)
    }
    const key = decodeKeystroke(msg.data)
    if (key === undefined) return
    this.keyCommand(msg.src, key)
  }

  private run(what: string, action: () => Promise<void>): void {
    this.opts.log(what)
    // One at a time: engaging pypilot takes a few steps (mode, wait,
    // enable, check).
    this.queue = this.queue
      .then(action)
      .catch((e) => this.opts.error(`${what}: ${String(e)}`))
      .then(() => this.poll())
  }

  // A SeaTalk1 key, as a Raymarine course computer takes it: Auto holds
  // the current heading, Standby lets go, ±1/±10 turn the boat that way in
  // Auto and in wind vane mode, Standby+Auto is wind vane, −1&−10 / +1&+10
  // tack, Track steers to the destination (or toggles GPS mode without
  // one), −1&+1 on the route goes on to the next waypoint. Keys are taken only from a pilot that is there.
  keyCommand(src: number, key: number, now = Date.now()): void {
    const k = `0x${key.toString(16)}`
    const action = keyAction(key)
    if (!action) {
      // 0x84: key let go; long presses
      if (key !== 0x84) this.opts.log(`keystroke ${k} from ${src}: no action`)
      return
    }
    // The converter can report one press twice
    const last = this.lastKey
    this.lastKey = { src, key, at: now }
    if (last && last.src === src && last.key === key && now - last.at < 300) return
    if (!this.status || this.status.state === 'off-line') {
      this.opts.log(`keystroke ${k} from ${src} refused: pypilot not connected`)
      return
    }
    this.keyAction(src, k, action, keyFamily(key), now)
  }

  private keyAction(src: number, k: string, a: KeyAction, family: string | undefined, now: number): void {
    const s = this.status!
    const from = `(key ${k} from ${src})`
    switch (a.kind) {
      case 'standby':
        this.run(`standby ${from}`, () => this.pilot.disengage())
        break
      case 'auto':
        // gps mode is left for compass, as after Track without a Go-To
        if (s.engaged && HEADING_STATES.has(s.state ?? '') && s.state !== 'route' && s.mode !== 'gps') return
        this.run(`auto ${from}`, () => this.pilot.setState('auto'))
        break
      case 'wind':
        if (s.engaged && s.state === 'wind') return
        this.run(`wind ${from}`, () => this.pilot.setState('wind'))
        break
      case 'track': {
        // With a destination Track steers to it. Without one it engages the
        // pilot's GPS mode (pypilot: holds the course over ground) and,
        // pressed again, goes back to compass.
        // (No path at all after a restart without a Go-To counts as none.)
        if (this.nav.hasDestination?.() !== true && this.pilot.setMode) {
          const mode = s.engaged && s.mode === 'gps' ? 'compass' : 'gps'
          this.run(`${mode} ${from}`, () => this.pilot.setMode!(mode))
          break
        }
        this.run(`track ${from}`, () => this.pilot.setState('route'))
        break
      }
      case 'tack':
        if (!s.engaged) {
          this.opts.log(`tack ${a.direction} ${from} refused: pilot not engaged`)
          return
        }
        this.run(`tack ${a.direction} ${from}`, () => this.pilot.tack(a.direction))
        break
      case 'nextWaypoint':
        this.watchPoint(now)
        if (!s.engaged || s.state !== 'route' || !this.nav.nextWaypoint) {
          this.opts.log(`next waypoint ${from} refused: pilot ${s.engaged ? s.state : 'not engaged'}`)
          return
        }
        if (now - this.pointChanged < WAYPOINT_QUIET) {
          this.opts.log(`next waypoint ${from} refused: the waypoint has just changed`)
          return
        }
        this.pointChanged = now
        this.run(`next waypoint ${from}`, () => this.nav.nextWaypoint!())
        break
      case 'adjust':
        this.keyAdjust(from, a.degrees, family, now)
        break
    }
    this.sendStatus(now)
  }

  // Notes a change of waypoint, also one not from the key (an arrival).
  private watchPoint(now: number): void {
    const point = this.nav.nextPoint?.()
    if (this.lastPoint !== undefined && point !== undefined && point !== this.lastPoint) this.pointChanged = now
    this.lastPoint = point
  }

  // ±1/±10: + turns the boat to starboard, in Auto (the target heading
  // grows) and in wind vane mode (the signed wind angle gets smaller), as
  // an adjustment does. Never while disengaged, where pypilot would take
  // it as a dodge, nor on the route, where the pilot computes the course.
  private keyAdjust(from: string, degrees: number, family: string | undefined, now: number): void {
    const s = this.status!
    const state = s.state ?? ''
    if (!s.engaged || !(state === 'wind' || (HEADING_STATES.has(state) && state !== 'route'))) {
      this.opts.log(`adjust ${degrees}° ${from} refused: pilot ${s.engaged ? state : 'not engaged'}`)
      return
    }
    // the same press seen in both key code sets
    const prev = this.lastAdjust
    this.lastAdjust = { degrees, family, at: now }
    if (prev && prev.degrees === degrees && prev.family !== family && now - prev.at < 400) return
    if (state === 'wind') {
      const current = this.held('wind', now) ?? this.targetWind()
      if (current !== undefined) this.commanded = { kind: 'wind', value: wrapPi(current - degrees * DEG), until: now + 3000 }
    } else {
      const current = this.held('heading', now) ?? this.targetMagnetic()
      if (current !== undefined) this.commanded = { kind: 'heading', value: wrapPi(current + degrees * DEG), until: now + 3000 }
    }
    this.run(`adjust ${degrees > 0 ? '+' : ''}${degrees}° ${from}`, () => this.pilot.adjust(adjustRadians(degrees)))
  }
}
