# Changelog

## [0.2.0](https://github.com/altarceyhun/pypilot-to-st6002/compare/v0.1.0...v0.2.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* the setting "Auto key: pypilot mode" is gone, Auto always holds the compass heading (Track without a route gives gps mode)

### Features

* -1 and +1 together go to the next waypoint ([b716e65](https://github.com/altarceyhun/pypilot-to-st6002/commit/b716e652e7fc01c628d57115cfceede09c54e448))
* read heading and rudder angle straight from pypilot ([b716e65](https://github.com/altarceyhun/pypilot-to-st6002/commit/b716e652e7fc01c628d57115cfceede09c54e448))
* recommend pypilot-to-axiom in the App Store ([7817f94](https://github.com/altarceyhun/pypilot-to-st6002/commit/7817f9407131632207e88905995bd8427c296814))


### Bug Fixes

* answer the Axiom's MDS queries so manual source selection works ([1624b05](https://github.com/altarceyhun/pypilot-to-st6002/commit/1624b05f7400c1a043d6c635e4ba237105ff1ebd))
* read the destination from the Course API, so a stopped route is gone at once ([b716e65](https://github.com/altarceyhun/pypilot-to-st6002/commit/b716e652e7fc01c628d57115cfceede09c54e448))
* take part in the Axiom's manual source selection ([394ca35](https://github.com/altarceyhun/pypilot-to-st6002/commit/394ca35625ddb34d078735db5fff83591c1c5d85))


### Documentation

* a shorter README in simple English ([b716e65](https://github.com/altarceyhun/pypilot-to-st6002/commit/b716e652e7fc01c628d57115cfceede09c54e448))

## 0.1.0 (2026-12-01)

First release.

* The keys of a Raymarine SeaTalk1 pilot head (ST6002 …) behind a SeaTalk-STNG converter control pypilot, directly over pypilot's TCP port: Standby, Auto, ±1/±10, wind vane (Standby + Auto), tack, Track (nav with a Go-To; gps and back to compass without one).
* The head is sent pypilot's status: heading, target, mode and rudder bar (datagrams 84 and 9C), and the WIND page in wind vane mode (7F).
* A mode change while engaged only changes pypilot's mode; from standby the current heading becomes the target, checked against what the boat measures.
* The plugin's own NMEA 2000 messages are kept out of Signal K.
* Settings in plain English, with a best-practice text for use next to pypilot-to-axiom.
