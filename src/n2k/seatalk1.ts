// SeaTalk1 pilot control heads (ST6002, ST7002, ST8002, …) behind a
// Raymarine SeaTalk-STNG converter (E22158). The converter carries every
// SeaTalk1 datagram both ways inside PGN 126720 as `3b 9f f0 81 <datagram>`:
// the head's key presses (0x86) come out on NMEA 2000, and a pilot status
// datagram (0x84) sent the same way reaches the head, which then leaves its
// "No pilot" screen. Layouts after Thomas Knauf's SeaTalk reference; the key
// codes checked against an ST6002 at anchor on 30 Nov 2026
// (test/fixtures/st6002-keys.log).

import type { OutMessage } from './n2k.js'
import { PGN, RAYMARINE } from './raymarine.js'

export type KeyAction =
  | { kind: 'auto' }
  | { kind: 'standby' }
  | { kind: 'wind' }
  | { kind: 'track' }
  | { kind: 'adjust'; degrees: number }
  | { kind: 'tack'; direction: 'port' | 'starboard' }
  | { kind: 'nextWaypoint' }

// Key codes of datagram 0x86. In standby the ST6002 sends 0x80–0x83 for −1,
// +1, −10, +10 and 0x84 when the key is let go; in Auto it sends the codes
// Knauf lists, 0x05–0x08 (both recorded on 30 Nov 2026,
// test/fixtures/st6002-*.log). Both sets are taken.
const KEYS: Record<number, KeyAction> = {
  0x01: { kind: 'auto' },
  0x02: { kind: 'standby' },
  0x03: { kind: 'track' },
  0x05: { kind: 'adjust', degrees: -1 },
  0x06: { kind: 'adjust', degrees: -10 },
  0x07: { kind: 'adjust', degrees: 1 },
  0x08: { kind: 'adjust', degrees: 10 },
  0x80: { kind: 'adjust', degrees: -1 },
  0x81: { kind: 'adjust', degrees: 1 },
  0x82: { kind: 'adjust', degrees: -10 },
  0x83: { kind: 'adjust', degrees: 10 },
  // −1 and −10 together / +1 and +10 together
  0x21: { kind: 'tack', direction: 'port' },
  0x22: { kind: 'tack', direction: 'starboard' },
  // Standby and Auto together: wind vane mode
  0x23: { kind: 'wind' },
  // −1 and +1 together, pressed short or long: the next waypoint, on the
  // route only. (In Track an ST6002 sends nothing for −10 and +10 together:
  // tried on 19 Dec 2026.)
  0x2e: { kind: 'nextWaypoint' }
}

export function keyAction(key: number): KeyAction | undefined {
  return KEYS[key]
}

// The two families of ±1/±10 codes, so that one press reported in both is
// taken once.
export function keyFamily(key: number): 'knauf' | 'st6002' | undefined {
  if (key >= 0x05 && key <= 0x08) return 'knauf'
  if (key >= 0x80 && key <= 0x83) return 'st6002'
  return undefined
}

// The mode nibble is bits: 0x2 Auto, 0x4 Vane, 0x8 Track, so wind vane is
// Auto|Vane (06) and track Auto|Track (0A). Knauf lists the bits alone; an
// ST6002 shows "Wind" for 06 and nothing for 04 (tried on 30 Nov 2026).
export const St1Mode = { standby: 0x0, auto: 0x2, vane: 0x6, track: 0xa } as const

export interface St1PilotStatus {
  // degrees, magnetic
  heading: number | undefined
  course: number | undefined
  mode: number
  // degrees, + to starboard
  rudder: number | undefined
  // show the rudder bar: the head shows it in Auto anyway, in standby only
  // with this bit
  rudderBar?: boolean
}

const deg360 = (d: number): number => ((Math.round(d) % 360) + 360) % 360

// Datagram 84 U6 VW XY 0Z 0M RR SS TT:
//  heading = (U & 3)·90 + (VW & 0x3f)·2 + 1 if U & 4
//  course  = (VW >> 6)·90 + XY / 2
//  Z mode (St1Mode), M alarms (none), RR rudder (signed °), SS display flags,
//  TT 0x08 as a course computer that is not an ST1000 sends it.
// The byte 0Z carries 0x40 above the mode: an S3 course computer sends 40
// in standby, and only then does the ST6002 show its rudder bar in standby
// (recorded and tried on 30 Nov 2026, test/fixtures/s3-standby.log). Knauf
// does not list the bit.
export function pilotStatusDatagram(s: St1PilotStatus): number[] {
  const h = s.heading === undefined ? 0 : deg360(s.heading)
  const c = s.course === undefined ? h : deg360(s.course)
  const hr = h % 90
  const u = ((h / 90) | 0) | (hr % 2 ? 0x4 : 0)
  const vw = ((hr >> 1) & 0x3f) | (((c / 90) | 0) << 6)
  const xy = ((c % 90) * 2) & 0xff
  const rr = s.rudder === undefined ? 0 : Math.max(-127, Math.min(127, Math.round(s.rudder))) & 0xff
  return [0x84, (u << 4) | 0x06, vw, xy, (s.mode & 0x0f) | (s.rudderBar ? 0x40 : 0), 0x00, rr, 0x00, 0x08]
}

// Datagram 9C U1 VW RR: heading (as in 84) and rudder. The S3 sends it once
// a second between its 84s; the bridge sends it five times a second so the
// head's rudder bar follows the wheel without a lag.
export function headingRudderDatagram(heading: number | undefined, rudder: number | undefined): number[] {
  const h = heading === undefined ? 0 : deg360(heading)
  const hr = h % 90
  const u = ((h / 90) | 0) | (hr % 2 ? 0x4 : 0)
  const rr = rudder === undefined ? 0 : Math.max(-127, Math.min(127, Math.round(rudder))) & 0xff
  return [0x9c, (u << 4) | 0x01, (hr >> 1) & 0x3f, rr]
}

export function headingRudderMessage(heading: number | undefined, rudder: number | undefined): OutMessage {
  return { pgn: PGN.seatalk, dst: 255, prio: 7, data: [...RAYMARINE, 0xf0, 0x81, ...headingRudderDatagram(heading, rudder)] }
}

// Datagram 7F X1 YY ZZ, not in Knauf: an S3 sends it every two seconds
// while in wind vane mode, and only with it does the ST6002 show its wind
// page: WIND and the angle held, worked out by the head as its own apparent
// wind angle (from the wind instrument's 10 datagrams) + YY/2. YY and ZZ are
// signed bytes, each sign repeated in X: bit 1/0 for YY ≥ 0 / < 0, bit 3/2
// for ZZ. The head does not show ZZ; the S3 sends the same value as YY at the
// lock, then it follows the wind (recorded and tried on 30 Nov 2026,
// test/fixtures/s3-vane.log). offset: angle held − apparent wind angle, in
// degrees, + to starboard.
export function windVaneDatagram(offset: number | undefined): number[] {
  const v = offset === undefined || !Number.isFinite(offset) ? 0 : Math.max(-127, Math.min(127, Math.round(offset * 2)))
  const x = v >= 0 ? 0xa : 0x5
  return [0x7f, (x << 4) | 0x01, v & 0xff, v & 0xff]
}

export function windVaneMessage(offset: number | undefined): OutMessage {
  return { pgn: PGN.seatalk, dst: 255, prio: 7, data: [...RAYMARINE, 0xf0, 0x81, ...windVaneDatagram(offset)] }
}

export function pilotStatusMessage(s: St1PilotStatus): OutMessage {
  return { pgn: PGN.seatalk, dst: 255, prio: 7, data: [...RAYMARINE, 0xf0, 0x81, ...pilotStatusDatagram(s)] }
}
