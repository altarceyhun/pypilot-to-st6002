import { describe, expect, it } from 'vitest'
import { heading, rudder } from '../src/pilot/boat.js'
import { navigation } from '../src/pilot/index.js'

const DEG = Math.PI / 180
const values = (v: Record<string, number>) => ({ fresh: (n: string) => v[n] })

describe("the boat's data from pypilot", () => {
  it('heading in radians; the rudder + to starboard, the other way round from pypilot', () => {
    const p = values({ 'imu.heading_lowpass': 70, 'rudder.angle': 3.7 })
    expect(heading(p)).toBeCloseTo(70 * DEG, 6)
    expect(rudder(p)).toBeCloseTo(-3.7 * DEG, 6)
  })

  it('the pilot side never takes heading or rudder from Signal K, which keeps old values', () => {
    const app = { getSelfPath: () => 1 }
    const gone = navigation(app, values({}))
    expect(gone.headingMagnetic()).toBeUndefined()
    expect(gone.headingTrue?.()).toBeUndefined()
    expect(gone.rudderAngle?.()).toBeUndefined()
    expect(navigation(app, values({ 'rudder.angle': -10 })).rudderAngle?.()).toBeCloseTo(10 * DEG, 6)
  })
})
