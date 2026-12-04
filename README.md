# pypilot-to-st6002

> [!WARNING]
> **Experimental.** This plugin lets a Raymarine ST6002 pilot head engage
> and steer your pilot. Try every key at anchor first, keep another way to
> stop the pilot within reach, and expect changes between versions. Not
> tried under way yet.

A Signal K plugin that lets you control [pypilot](https://pypilot.org) from
a Raymarine SeaTalk1 pilot head: ST6002, and likely ST7002 and ST8002 too.
The head shows pypilot's mode, heading, target and rudder angle, just as it
did with a Raymarine course computer.

## How it works

The ST6002 is on SeaTalk1, an older Raymarine network. A Raymarine
SeaTalk-STNG converter (E22158) connects it to NMEA 2000 and passes
SeaTalk1 messages both ways.

The plugin joins NMEA 2000 with a small node of its own (address 205).
When you press a key on the ST6002, the plugin turns it into a pypilot
command. pypilot's answer goes back to the head: the mode, heading and
target once a second, the rudder angle five times a second.

The plugin talks to pypilot directly, over pypilot's own TCP port (23322).
No other autopilot plugin is needed in between. While pypilot cannot be
reached, the plugin sends nothing, so the head shows "No pilot", and its
keys do nothing.

| ST6002 key | pypilot |
|---|---|
| Standby | disengaged |
| Auto | engaged in the *Auto key* mode (compass by default), holding the heading the boat has now |
| −1 / +1 / −10 / +10 | the target changes by that much, in Auto and in wind vane mode |
| Standby + Auto together | wind vane: engaged in the *Wind key* mode (wind or true wind), holding the wind angle the boat has now |
| −1 & −10 together / +1 & +10 together | pypilot tacks. It waits `ap.tack.delay` first and picks the side by the wind itself |
| Track | with a Go-To: nav mode, following the Go-To. Without one: gps mode (holds the course over ground); press again to go back to compass |

How the plugin changes pypilot's mode:

1. **The pilot is already engaged** (for example you go from Auto to wind
   vane): the plugin only tells pypilot the new mode. pypilot keeps the
   boat where it is and sets the new target itself. The boat does not turn
   suddenly, and the pilot does not go to standby in between.
2. **The pilot is in standby:** the plugin first sets the mode, then tells
   pypilot to take the boat's heading (or wind angle) right now as the
   target, and then engages. Without this, pypilot could pick up an old
   target and turn the boat towards it.
3. **Safety check:** after engaging, the plugin compares pypilot's target
   with the heading (or wind angle) the boat measures. If they are more
   than 25° apart, something went wrong, and the plugin puts pypilot back
   in standby at once.

±1 / ±10 are never sent while pypilot is in standby (pypilot would take
them as a manual rudder move) or in nav mode (pypilot steers the course
itself there). One key press is taken once, even when the converter
reports it twice.

### Wind vane page

In wind vane mode the ST6002 shows WIND and the wind angle it holds; ±1 /
±10 change that angle. The head works the angle out from its own wind
reading at the moment you pressed Standby + Auto, and pypilot locks its
own reading of the same moment. The two can differ by a few degrees (for
example 104° on the head and 100° in pypilot). The boat steers by
pypilot's angle.

### Go-To

A Go-To on a plotter reaches Signal K, and Signal K's NMEA 0183 output
passes it to pypilot as APB sentences. Once pypilot has them, Track puts it
in nav mode. The head shows TRACK and the bearing.

When you stop the Go-To while pypilot follows it, pypilot keeps the last
bearing. pypilot-to-axiom handles this (it puts pypilot back in Auto,
holding the current heading); this plugin does not.

### Its own messages stay out of Signal K

The Signal K server reads NMEA 2000 like any other device, so it would take
the plugin's own messages back in (the pilot state from `can0.205`). The
plugin drops everything that comes from its own address before it reaches
Signal K.

## What works

| | |
|---|---|
| Standby, Auto | yes |
| ±1 / ±10 | yes; the head shows the new target at once |
| Wind vane (Standby + Auto), ±1 / ±10 | yes; the head shows the WIND page and the angle held |
| Tack | yes, while engaged; pypilot chooses the side by the wind |
| Track with a Go-To | yes; the head shows TRACK and the bearing |
| Track without a Go-To | yes; gps, then back to compass |
| Rudder bar | yes, in standby too |
| Pilot alarms, the head's set-up and calibration menus | not done |

## Requirements

- A Signal K server on Linux, with the NMEA 2000 network on SocketCAN
  (`can0`). The plugin opens its own CAN channel through the server's
  canboatjs and claims its own address.
- Node.js 22 or newer.
- A Raymarine SeaTalk-STNG converter (E22158) between the ST6002 and
  NMEA 2000.
- pypilot, reachable over the network on its TCP port (23322 by default).
- For Track with a Go-To: Signal K must send APB over NMEA 0183 (for
  example signalk-to-nmea0183 with APB, on port 10110), and pypilot must
  read it (pypilot's NMEA client set to that address and port).
- Turn off signalk-raymarine-pilot-bridge, and any real course computer
  on the SeaTalk1 network.

## Install

In the Signal K Admin UI, open the App Store and look for
**pypilot to ST6002**. On npm the package is
[`@altarceyhun/pypilot-to-st6002`](https://www.npmjs.com/package/@altarceyhun/pypilot-to-st6002).

## Settings

A short best-practice text is shown above the settings in the Admin UI.

**pypilot**

| Setting | Default | |
|---|---|---|
| pypilot address | `localhost` | IP or name of the computer pypilot runs on |
| pypilot port | 23322 | change only if you changed it in pypilot |

**Pilot keys: what pypilot does**

| Setting | Default | |
|---|---|---|
| Auto key: pypilot mode | compass | `compass`, `gps` (course over ground) or `keep` (stay in whichever pypilot is in) |
| Wind key: pypilot mode | apparent | `apparent` (pypilot wind), `true` (pypilot true wind) or `keep` |

**NMEA 2000**

| Setting | Default | |
|---|---|---|
| CAN interface | `can0` | |
| NMEA 2000 address | 205 | |
| Unique number | 1851205 | do not change it once set |

Settings saved by an older version are read and saved again in these
groups; settings that are gone are dropped.

## Technical notes

The converter carries each SeaTalk1 message inside NMEA 2000 PGN 126720 as
`3b 9f f0 81 <SeaTalk1 datagram>`. The plugin claims as a Raymarine network
device, not as a pilot, so an Axiom does not see a second course computer.

- Keys come as datagram 86. The ST6002 sends ±1 / ±10 as 05–08 in Auto and
  as 80–83 in standby (84 when the key is let go); both are taken.
- Pilot status goes out as datagram 84 (once a second), heading and rudder
  as 9C (every 200 ms), and the course computer identification 90 (every
  10 s).
- In 84 the mode is a set of bits: 2 Auto, 4 Vane, 8 Track. Wind vane is 06,
  track 0A. In standby an extra bit (40) makes the ST6002 show its rudder
  bar, as a Raymarine S3 course computer sends it. In wind vane mode the
  course field is the big number on the head, so it carries the heading.
- Datagram 7F `X1 YY ZZ` makes the ST6002 show its WIND page. The angle it
  shows is its own wind angle at the moment wind vane was selected, plus
  YY/2 (a signed byte, half degrees; X holds the signs). An S3 sends it in
  wind vane mode; it is not in Thomas Knauf's SeaTalk reference.

Datagram layouts follow Thomas Knauf's SeaTalk reference; 7F and the
standby bit come from recordings of a Raymarine S3 (`test/fixtures/`).

## Other plugins

- **[pypilot-to-axiom](https://github.com/altarceyhun/pypilot-to-axiom)**
  does the same for a Raymarine Axiom plotter on NMEA 2000. Both plugins can
  run at the same time. To use them together:
  1. Give each its own NMEA 2000 address and unique number. Keep the
     defaults: 205 / 1851205 here, 204 / 1851204 there.
  2. Enter the same pypilot address and port in both.
  3. Choose the same *Auto key* and *Wind key* modes in both.
  4. The rudder angle on NMEA 2000 and a stopped Go-To are handled by
     pypilot-to-axiom.

## License

MIT
