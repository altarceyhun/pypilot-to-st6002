// The Raymarine side of PGN 126720: the proprietary header and the SeaTalk1
// datagrams a SeaTalk-STNG converter carries in it (`3b 9f f0 81 <datagram>`).

import type { OutMessage } from './n2k.js'

// Manufacturer 1851 (Raymarine), reserved bits set, industry 4 (marine).
export const RAYMARINE = [0x3b, 0x9f] as const

export const PGN = {
  groupFunction: 126208,
  seatalk: 126720
} as const

// SeaTalk1 keystroke (126720 f0 81 86): key code and its inverse.
export function decodeKeystroke(data: Uint8Array): number | undefined {
  if (data.length < 8) return undefined
  if (data[0] !== RAYMARINE[0] || data[2] !== 0xf0 || data[3] !== 0x81 || data[4] !== 0x86) return undefined
  const key = data[6]
  return (key ^ data[7]) === 0xff ? key : undefined
}

// SeaTalk1 "device identification", device 5 = course computer.
export function deviceIdentificationMessage(): OutMessage {
  return { pgn: PGN.seatalk, dst: 255, prio: 7, data: [...RAYMARINE, 0xf0, 0x81, 0x90, 0x10, 0x05] }
}

// Questions the Axiom puts to every Raymarine device as group function
// Requests for 126720, and the answers we give:
// - f0 7c (data source query): the p70 control head's, as recorded: an
//   Acknowledge with "PGN not supported" (we publish no data to choose);
// - f0 85 <sub> (MDS, multiple data sources): the E22158 SeaTalk-STNG
//   converter's, as recorded on this boat. Leaving 00 unanswered lists the
//   device as not MDS-compliant, leaving 01 unanswered fails a manual source
//   selection. Sub-commands we have no recording of get the 00 answer,
//   which the Axiom takes.
// What the fields mean is not known.
const MDS_ANSWERS: Record<number, number[]> = {
  0x00: [0x00, 0x00, 0x00, 0x02, 0x00, 0x01],
  // the converter answers 01 00 00 03 02 03 04: three data types it
  // offers (04 is wind); we offer none, or the Axiom lists us as a source
  0x01: [0x01, 0x00, 0x00, 0x00]
}

export function sourceQueryReply(data: Uint8Array, dst: number): OutMessage | undefined {
  const d = Array.from(data)
  if (d.length < 11 || d[0] !== 0x00 || d[1] !== 0x00 || d[2] !== 0xef || d[3] !== 0x01) return undefined
  const params = d.slice(11).map((b) => b.toString(16).padStart(2, '0')).join(' ')
  if (!params.startsWith('01 3b')) return undefined
  if (params.includes('04 f0 05 7c')) return { pgn: PGN.groupFunction, dst, prio: 3, data: [0x02, 0x00, 0xef, 0x01, 0x01, 0x00] }
  const mds = params.indexOf('04 f0 85')
  if (mds >= 0) {
    const rest = params.slice(mds + '04 f0 85'.length).trim().split(' ')
    const sub = rest[0] === '05' && rest[1] ? parseInt(rest[1], 16) : 0
    // 08 07 <type>: our sources of a data type; with none the converter
    // answers 08 00 00 <type> ff
    const body = sub === 0x08 && rest[3] ? [0x08, 0x00, 0x00, parseInt(rest[3], 16), 0xff] : (MDS_ANSWERS[sub] ?? MDS_ANSWERS[0x00])
    return { pgn: PGN.seatalk, dst, prio: 7, data: [...RAYMARINE, 0xf0, 0x85, ...body] }
  }
  return undefined
}

// The source the user picked, sent to each device as 126720
// `f0 85 05 00 00 <transaction, 3 bytes> ...`; the converter acknowledges
// with `f0 85 06 00 00 <transaction> 00 00`. A device that does not answer
// makes the Axiom report that it could not be configured.
export function mdsSelectReply(data: Uint8Array, dst: number): OutMessage | undefined {
  if (data.length < 10 || data[0] !== RAYMARINE[0] || data[2] !== 0xf0 || data[3] !== 0x85 || data[4] !== 0x05) return undefined
  return { pgn: PGN.seatalk, dst, prio: 7, data: [...RAYMARINE, 0xf0, 0x85, 0x06, 0x00, 0x00, data[7], data[8], data[9], 0x00, 0x00] }
}
