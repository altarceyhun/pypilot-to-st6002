// The plugin's own place on the NMEA 2000 bus: a second SocketCAN channel
// with its own address claim, opened through the canboatjs that ships with
// the Signal K server. canboatjs pulls in native socketcan bindings, which a
// plugin cannot install itself (app-store installs skip install scripts), so
// the plugin borrows the server's copy. Approach and resolver after
// htool/signalk-navico-autopilot-bridge (MIT).

import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import type { Bus } from '../pilot/bridge.js'
import { FastPacketAssembler, canId, fastPacketFrames, isFastPacket, toActisense, type N2kMessage, type OutMessage, type RawFrame } from './n2k.js'

/* eslint-disable @typescript-eslint/no-explicit-any */

export function resolveCanboat(): any {
  // The server's own copy first: that is the one whose native socketcan
  // module is built. Another plugin may have pulled an older canboatjs into
  // the config directory without its native part (installs skip scripts).
  // The plugin's own tree is the fallback, for tests and development.
  const candidates = [process.argv[1], import.meta.url].filter(Boolean) as string[]
  const errors: string[] = []
  for (const from of candidates) {
    try {
      return createRequire(from)('@canboat/canboatjs')
    } catch (e) {
      errors.push(`${from}: ${String(e)}`)
    }
  }
  throw new Error(`@canboat/canboatjs not found next to the plugin nor in the Signal K server (${errors.join('; ')})`)
}

export interface CanBusOptions {
  canInterface: string
  preferredAddress: number
  uniqueNumber: number
  modelId: string
  softwareVersion: string
  serial: string
  log: (msg: string) => void
  error: (msg: string) => void
}

// Model ID and installation description are strings of at most 32
// characters on the bus.
export const MODEL_ID_MAX = 32


// Address claim and product information. The node is not a pilot: it
// claims as a Raymarine network device (class 25, function 130), so that an
// Axiom does not take it for a second course computer. The SeaTalk-STNG
// converter passes its SeaTalk1 datagrams on all the same.
export function identity(o: Pick<CanBusOptions, 'uniqueNumber' | 'modelId' | 'softwareVersion' | 'serial'>) {
  return {
    addressClaim: {
      pgn: 60928,
      dst: 255,
      prio: 6,
      fields: {
        uniqueNumber: o.uniqueNumber,
        manufacturerCode: 1851, // Raymarine
        deviceInstanceLower: 0,
        deviceInstanceUpper: 0,
        deviceFunction: 130, // PC gateway
        deviceClass: 25, // Inter/Intranetwork device
        systemInstance: 0,
        industryGroup: 4, // Marine
        arbitraryAddressCapable: 1
      }
    },
    productInfo: {
      pgn: 126996,
      dst: 255,
      fields: {
        nmea2000Version: 2.1,
        productCode: 1185,
        modelId: o.modelId.slice(0, MODEL_ID_MAX),
        softwareVersionCode: o.softwareVersion,
        modelVersion: 'SeaTalk1 pilot head bridge',
        modelSerialCode: o.serial,
        certificationLevel: 1,
        loadEquivalency: 1
      }
    },
    // Configuration information, which canboatjs sends on request only when
    // it is given one.
    configurationInfo: {
      pgn: 126998,
      dst: 255,
      fields: {
        installationDescription1: o.modelId.slice(0, MODEL_ID_MAX),
        installationDescription2: 'pypilot-to-st6002',
        manufacturerInformation: 'Raymarine'
      }
    }
  }
}

export class CanBus implements Bus {
  private canbus: any
  private readonly emitter = new EventEmitter()
  private readonly assembler = new FastPacketAssembler()
  private parser: any
  private claimed = false
  private fastSeq = 0

  constructor(
    private opts: CanBusOptions,
    private readonly onMessage: (msg: N2kMessage) => void
  ) {}

  start(): void {
    const canboat = resolveCanboat()
    const Canbus = canboat.canbus
    this.parser = new canboat.FromPgn({})
    const app: any = this.emitter
    app.setProviderStatus = (_id: unknown, msg: string) => this.opts.log(`canbus: ${msg}`)
    app.setProviderError = (_id: unknown, msg: string) => this.opts.error(`canbus: ${msg}`)
    this.emitter.on('nmea2000OutAvailable', () => {
      this.claimed = true
      this.opts.log(`address claimed: ${this.address()}`)
    })
    const { addressClaim, productInfo, configurationInfo } = identity(this.opts)
    this.canbus = new Canbus({
      canDevice: this.opts.canInterface,
      app,
      providerId: 'pypilot-to-st6002',
      addressClaim,
      productInfo,
      configurationInfo,
      preferredAddress: this.opts.preferredAddress,
      uniqueNumber: this.opts.uniqueNumber,
      transmitPGNs: [126208, 126720]
    })
    this.canbus.on('data', (raw: any) => this.frame(raw))
  }

  private frame(raw: any): void {
    const frame: RawFrame = {
      pgn: raw.pgn.pgn,
      src: raw.pgn.src,
      dst: raw.pgn.dst,
      prio: raw.pgn.prio,
      data: Uint8Array.from(raw.data)
    }
    // ISO requests and address claims go to canboatjs' device, which
    // answers them (claim, product info) and defends our address.
    if (frame.pgn === 59904 || frame.pgn === 60928) {
      try {
        const parsed = this.parser.parse({ pgn: raw.pgn, length: raw.length, data: raw.data })
        if (parsed) this.emitter.emit('N2KAnalyzerOut', parsed)
      } catch (e) {
        this.opts.error(`parse ${frame.pgn}: ${String(e)}`)
      }
      return
    }
    const msg = this.assembler.push(frame)
    if (msg) this.onMessage(msg)
  }

  address(): number | undefined {
    if (!this.claimed) return undefined
    return this.canbus?.candevice?.address
  }

  send(msg: OutMessage): void {
    // canboatjs sends anything up to 8 bytes as one plain frame (126720
    // excepted); a short fast-packet message, such as a 126208 Acknowledge,
    // must still go as a fast packet.
    const address = this.address()
    const channel = this.canbus?.channel
    if (isFastPacket(msg.pgn) && msg.pgn !== 126720 && msg.data.length <= 8 && address !== undefined && channel) {
      const id = canId(msg.pgn, msg.prio, msg.dst, address)
      for (const data of fastPacketFrames(msg.data, this.fastSeq)) channel.send({ id, ext: true, data: Buffer.from(data) })
      this.fastSeq = (this.fastSeq + 1) & 7
      return
    }
    this.canbus?.sendPGN(toActisense(msg))
  }

  stop(): void {
    try {
      this.canbus?.candevice?.stop?.()
      this.canbus?.channel?.stop?.()
      this.canbus?.end?.()
    } catch (e) {
      this.opts.error(`stop: ${String(e)}`)
    }
    this.canbus = undefined
    this.claimed = false
  }
}
