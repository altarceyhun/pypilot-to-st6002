# pypilot-to-st6002

> [!WARNING]
> **Experimental.** This plugin can steer your boat. It has been tried on
> one boat only. Test every key at anchor first. Always have another way to
> stop the pilot.

Control [pypilot](https://pypilot.org) from a Raymarine ST6002 pilot head.

This is a Signal K plugin. You press the keys on the ST6002, and pypilot
steers the boat. The ST6002 shows the mode, heading, target and rudder
angle. The ST7002 and ST8002 may work too, but they are not tested.

## What you need

- A Signal K server on Linux, connected to NMEA 2000 (`can0`)
- Node.js 22 or newer
- pypilot
- A Raymarine SeaTalk-STNG converter (E22158) between the ST6002 and
  NMEA 2000
- To follow a route: Signal K must send APB sentences to pypilot. You can
  use the signalk-to-nmea0183 plugin with APB turned on.

Turn off signalk-raymarine-pilot-bridge. Do not use another course computer
on the SeaTalk1 network.

## Install

Open the App Store in Signal K and search for **pypilot to ST6002**. You can
also find it on
[npm](https://www.npmjs.com/package/@altarceyhun/pypilot-to-st6002).

## Keys

| On the ST6002 | What pypilot does |
|---|---|
| Standby | Stops steering |
| Auto | Holds the current compass heading |
| −1 / +1 / −10 / +10 | Changes the heading or wind angle. Does nothing in Standby or Track |
| Standby + Auto | Holds the current wind angle (wind vane mode) |
| −1 & −10, or +1 & +10 | Tacks the boat. pypilot chooses the side from the wind |
| Track | Follows the route or Go-To. Without a route, it holds the course over ground. Press again to go back to the heading |
| −1 & +1 | Goes to the next waypoint. See below |

When you engage the pilot, the plugin checks the target. If it is more than
25° away from the boat's heading or wind angle, the pilot goes back to
Standby.

### Next waypoint

Press −1 and +1 together in Track mode to go to the next waypoint. **The
boat can turn at once.**

This works only with a route in Signal K, for example from Freeboard. It
does not work with a route from the plotter. After a waypoint change, wait
5 seconds before you press again.

## Good to know

- If the ST6002 shows "No pilot", the plugin cannot reach pypilot. The keys
  do nothing then.
- In wind vane mode, the angle on the ST6002 can be a few degrees different
  from pypilot. The boat steers by pypilot's angle.
- The heading and rudder angle come straight from pypilot.
- Pilot alarms and the set-up menus of the ST6002 do not work.
- This plugin does not react when you stop a route. pypilot keeps its last
  course.

## Settings

The default values are fine for most boats.

**pypilot**

| Setting | Default | Notes |
|---|---|---|
| pypilot address | `localhost` | The computer that runs pypilot |
| pypilot port | 23322 | |

**Pilot keys: what pypilot does**

| Setting | Default | Notes |
|---|---|---|
| Wind key: pypilot mode | `apparent` | Or `true` wind. `keep` does not change between them |

**NMEA 2000**

| Setting | Default | Notes |
|---|---|---|
| CAN interface | `can0` | |
| NMEA 2000 address | 205 | |
| Unique number | 1851205 | Do not change it later |

## Use with an Axiom

[pypilot-to-axiom](https://github.com/altarceyhun/pypilot-to-axiom) does the
same job for a Raymarine Axiom plotter. You can use both plugins together.
Keep the default address and unique number in each one. Use the same pypilot
address and Wind key setting in both. In pypilot-to-axiom, leave the Auto key
on `compass`.

## For developers

The converter puts SeaTalk1 messages inside NMEA 2000 PGN 126720. The
message details are in `src/n2k/seatalk1.ts`, and recordings are in
`test/fixtures/`. The message layouts come from Thomas Knauf's SeaTalk
reference.

## License

MIT
