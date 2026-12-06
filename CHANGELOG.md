# Changelog

## [0.2.0](https://github.com/altarceyhun/pypilot-to-st6002/compare/v0.1.0...v0.2.0) (2026-12-06)


### Features

* recommend pypilot-to-axiom in the App Store ([7817f94](https://github.com/altarceyhun/pypilot-to-st6002/commit/7817f9407131632207e88905995bd8427c296814))

## 0.1.0 (2026-12-01)

First release.

* The keys of a Raymarine SeaTalk1 pilot head (ST6002 …) behind a SeaTalk-STNG converter control pypilot, directly over pypilot's TCP port: Standby, Auto, ±1/±10, wind vane (Standby + Auto), tack, Track (nav with a Go-To; gps and back to compass without one).
* The head is sent pypilot's status: heading, target, mode and rudder bar (datagrams 84 and 9C), and the WIND page in wind vane mode (7F).
* A mode change while engaged only changes pypilot's mode; from standby the current heading becomes the target, checked against what the boat measures.
* The plugin's own NMEA 2000 messages are kept out of Signal K.
* Settings in plain English, with a best-practice text for use next to pypilot-to-axiom.
