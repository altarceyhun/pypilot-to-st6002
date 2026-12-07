import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { identity } from '../src/n2k/canbus.js'
import { canId, fastPacketFrames } from '../src/n2k/n2k.js'

describe('identity on the bus', () => {
  it('claims as a Raymarine network device, not as a second pilot', () => {
    const require = createRequire(import.meta.url)
    const { toPgn, FromPgn } = require('@canboat/canboatjs')
    const { addressClaim, productInfo, configurationInfo } = identity({ uniqueNumber: 1851205, modelId: 'pypilot to ST6002', softwareVersion: '1.0', serial: '1851205' })
    const parser = new FromPgn({})
    const claim = parser.parsePgnData({ pgn: 60928, src: 205, dst: 255, prio: 6 }, 8, Buffer.from(toPgn(addressClaim)), false)
    expect(claim.fields).toMatchObject({ uniqueNumber: 1851205, manufacturerCode: 'Raymarine', deviceFunction: 130, industryGroup: 'Marine Industry' })
    expect(claim.fields.deviceClass).not.toBe('Steering and Control surfaces')
    const pi = Buffer.from(toPgn(productInfo))
    expect(parser.parsePgnData({ pgn: 126996, src: 205, dst: 255, prio: 6 }, pi.length, pi, true).fields.modelId).toBe('pypilot to ST6002')
    const ci = Buffer.from(toPgn(configurationInfo))
    expect(parser.parsePgnData({ pgn: 126998, src: 205, dst: 255, prio: 6 }, ci.length, ci, true).pgn).toBe(126998)
  })
})

describe('short fast packets', () => {
  it('frames a 6-byte group function as one fast packet, as a p70 does', () => {
    // p70 answering the Axiom (address 0): 19ED0005#00060200EF010100
    expect(canId(126208, 3, 0, 205)).toBe(0x0ded00cd)
    expect(fastPacketFrames([0x02, 0x00, 0xef, 0x01, 0x01, 0x00], 0)).toEqual([[0x00, 0x06, 0x02, 0x00, 0xef, 0x01, 0x01, 0x00]])
  })

  it('carries an 8-byte message on to a second frame padded with 0xff', () => {
    expect(fastPacketFrames([1, 2, 3, 4, 5, 6, 7, 8], 2)).toEqual([
      [0x40, 0x08, 1, 2, 3, 4, 5, 6],
      [0x41, 7, 8, 0xff, 0xff, 0xff, 0xff, 0xff]
    ])
  })
})
