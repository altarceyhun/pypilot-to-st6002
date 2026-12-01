// The Raymarine side of PGN 126720: the proprietary header and the SeaTalk1
// datagrams a SeaTalk-STNG converter carries in it (`3b 9f f0 81 <datagram>`).

import type { OutMessage } from './n2k.js'

// Manufacturer 1851 (Raymarine), reserved bits set, industry 4 (marine).
export const RAYMARINE = [0x3b, 0x9f] as const

export const PGN = {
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
