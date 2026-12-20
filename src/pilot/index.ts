// The boat's data for the pilot side: heading and rudder from pypilot, the
// wind, the variation and the course from the Signal K server.

import { heading, rudder, type Values } from './boat.js'
import type { Navigation } from './bridge.js'

/* eslint-disable @typescript-eslint/no-explicit-any */

export function navigation(app: any, pypilot: Values): Navigation {
  const num = (path: string): number | undefined => {
    const v = app.getSelfPath(path)
    return typeof v === 'number' ? v : undefined
  }
  // The Course API's own record. The data model can keep the plotter's last
  // position after the destination was cleared: the source priorities drop
  // the server's word for it (19 Dec 2026).
  let course: any
  const destination = (): { latitude: number; longitude: number } | undefined => {
    const p = course ? course.nextPoint?.position : app.getSelfPath('navigation.courseGreatCircle.nextPoint.position')?.value
    return p && typeof p.latitude === 'number' && typeof p.longitude === 'number' ? p : undefined
  }
  const refresh = async (): Promise<void> => {
    if (typeof app.getCourse !== 'function') return
    try {
      course = await app.getCourse()
    } catch {
      course = undefined // the data model then
    }
  }
  return {
    refresh,
    headingMagnetic: () => heading(pypilot),
    variation: () => num('navigation.magneticVariation.value'),
    windAngleApparent: () => num('environment.wind.angleApparent.value'),
    rudderAngle: () => rudder(pypilot),
    windAngleTrue: () => num('environment.wind.angleTrueWater.value') ?? num('environment.wind.angleTrueGround.value'),
    hasDestination: () => {
      if (!course && app.getSelfPath('navigation.courseGreatCircle.nextPoint.position') === undefined) return undefined
      return destination() !== undefined
    },
    nextPoint: () => {
      const p = destination()
      return p === undefined ? undefined : `${p.latitude},${p.longitude}`
    },
    // As Freeboard skips a point: the next one, then the leg from the boat.
    nextWaypoint: async () => {
      if (typeof app.getCourse !== 'function' || typeof app.activateRoute !== 'function' || typeof app.restartCourse !== 'function') {
        throw new Error('this Signal K server does not let plugins change the course')
      }
      const c = await app.getCourse()
      const r = c?.activeRoute
      if (!r) throw new Error('no active route')
      const pointIndex = r.pointIndex + 1
      if (!(pointIndex < r.pointTotal)) throw new Error('already at the last waypoint')
      await app.activateRoute({ href: r.href, reverse: r.reverse, pointIndex, arrivalCircle: c.arrivalCircle })
      await app.restartCourse()
    }
  }
}
