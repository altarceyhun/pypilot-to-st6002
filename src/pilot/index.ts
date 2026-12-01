// What the pilot side needs from the Signal K server: the boat's data.

import type { Navigation } from './bridge.js'

/* eslint-disable @typescript-eslint/no-explicit-any */

export function navigation(app: any): Navigation {
  const num = (path: string): number | undefined => {
    const v = app.getSelfPath(path)
    return typeof v === 'number' ? v : undefined
  }
  return {
    headingTrue: () => num('navigation.headingTrue.value'),
    headingMagnetic: () => num('navigation.headingMagnetic.value'),
    variation: () => num('navigation.magneticVariation.value'),
    windAngleApparent: () => num('environment.wind.angleApparent.value'),
    rudderAngle: () => num('steering.rudderAngle.value'),
    windAngleTrue: () => num('environment.wind.angleTrueWater.value') ?? num('environment.wind.angleTrueGround.value'),
    hasDestination: () => {
      const p = app.getSelfPath('navigation.courseGreatCircle.nextPoint.position')
      if (p === undefined) return undefined
      return p?.value != null
    }
  }
}
