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
// - f0 85 (MDS compliance query): the E22158 SeaTalk-STNG converter's, as
//   recorded on this boat. A device that leaves it unanswered is listed as
//   not MDS-compliant, and the Axiom refuses manual data source selection.
// What the fields of either mean is not known.
export function sourceQueryReply(data: Uint8Array, dst: number): OutMessage | undefined {
  const d = Array.from(data)
  if (d.length < 11 || d[0] !== 0x00 || d[1] !== 0x00 || d[2] !== 0xef || d[3] !== 0x01) return undefined
  const params = d.slice(11).map((b) => b.toString(16).padStart(2, '0')).join(' ')
  if (!params.startsWith('01 3b')) return undefined
  if (params.includes('04 f0 05 7c')) return { pgn: PGN.groupFunction, dst, prio: 3, data: [0x02, 0x00, 0xef, 0x01, 0x01, 0x00] }
  if (params.includes('04 f0 85')) return { pgn: PGN.seatalk, dst, prio: 7, data: [...RAYMARINE, 0xf0, 0x85, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01] }
  return undefined
}
