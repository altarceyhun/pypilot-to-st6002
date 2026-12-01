// pypilot-to-st6002: a SeaTalk1 pilot control head (ST6002, ST7002, …)
// behind a Raymarine SeaTalk-STNG converter (E22158) controls pypilot. The
// plugin owns a small NMEA 2000 node of its own, takes the head's key
// presses that the converter puts on the bus and sends the head the pilot
// status as SeaTalk1 datagrams. It talks to pypilot directly.

import { ConfigSchema, groupConfig, needsRegrouping, readConfig, type Config } from './config.js'
import { CanBus } from './n2k/canbus.js'
import { guardEcho } from './n2k/echo.js'
import { Bridge } from './pilot/bridge.js'
import { navigation } from './pilot/index.js'
import { PypilotConnection, PypilotPilot } from './pilot/pypilot.js'

export { ConfigSchema, type Config } from './config.js'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default function plugin(app: any) {
  let bus: CanBus | undefined
  let bridge: Bridge | undefined
  let conn: PypilotConnection | undefined
  let statusTimer: NodeJS.Timeout | undefined

  return {
    id: 'pypilot-to-st6002',
    name: 'pypilot to ST6002 (experimental)',
    description:
      'EXPERIMENTAL: a SeaTalk1 pilot head (ST6002 …) behind a SeaTalk-STNG converter controls pypilot and shows its status. Test at anchor first.',
    schema: () => ConfigSchema,

    start(config: unknown) {
      const c: Config = readConfig(config)
      if (needsRegrouping(config) && typeof app.savePluginOptions === 'function') {
        app.savePluginOptions(groupConfig(c), (err: unknown) => {
          if (err) app.error(`saving the settings in groups: ${String(err)}`)
        })
      }
      const log = (m: string) => app.debug(m)
      const error = (m: string) => app.error(m)
      const nav = navigation(app)
      const p = (conn = new PypilotConnection(c.pypilotHost, c.pypilotPort, log))
      const pilot = new PypilotPilot(p, { nav, headingMode: c.headingMode, windMode: c.windMode, log })
      const b = (bus = new CanBus(
        {
          canInterface: c.canInterface,
          preferredAddress: c.preferredAddress,
          uniqueNumber: c.uniqueNumber,
          modelId: 'pypilot to ST6002',
          softwareVersion: '1.0',
          serial: String(c.uniqueNumber),
          log,
          error
        },
        (msg) => bridge?.handle(msg)
      ))
      // our own messages, read back by the server from NMEA 2000, stay out
      // of Signal K
      guardEcho(app, () => b.address())
      bridge = new Bridge(b, pilot, nav, { targetReference: 'true', log, error })
      try {
        b.start()
      } catch (e) {
        app.setPluginError(String(e))
        return
      }
      p.start()
      bridge.start()
      statusTimer = setInterval(() => {
        const addr = b.address()
        const s = bridge?.currentStatus()
        app.setPluginStatus(
          [
            addr === undefined ? 'claiming address' : `address ${addr}`,
            !p.connected
              ? `pypilot not connected (${c.pypilotHost}:${c.pypilotPort})`
              : s?.engaged
                ? `pypilot engaged, ${s.mode ?? s.state}`
                : 'pypilot standby'
          ].join(', ')
        )
      }, 2000)
    },

    stop() {
      if (statusTimer) clearInterval(statusTimer)
      statusTimer = undefined
      bridge?.stop()
      bridge = undefined
      conn?.stop()
      conn = undefined
      bus?.stop()
      bus = undefined
    }
  }
}
