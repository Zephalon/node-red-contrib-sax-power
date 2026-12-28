# SAX Power for Node-RED

Reads battery storage systems from SAX Power: state of charge, battery, grid and solar power, house consumption, charge cycles and errors.

![The SAX Power node in Node-RED, next to it the readings with their sources](https://raw.githubusercontent.com/Zephalon/node-red-contrib-sax-power/main/docs/editor.png)

- **Modbus first:** The values come straight from your home network. If you like, the web portal fills in what is missing there.
- **Powers that match:** Solar, battery and grid always come from the same source, so that the house consumption is right.
- **Read only:** The node changes nothing on the battery and nothing in the portal.
- **Easy on the battery:** All nodes share a single, permanent connection.
- **Tells you where a value comes from** and when it was measured.

Unofficial project, not affiliated with the manufacturer.

## Installation

In Node-RED, open *Manage palette → Install*, search for `@zephalon/node-red-sax-power` and install it. Or in your Node-RED user directory (usually `~/.node-red`):

```bash
npm install @zephalon/node-red-sax-power
```

Requires Node-RED 3 and Node.js 18.3 or later.

## Setup

Drag the *SAX Power* node into a flow and add your battery. The editor labels are in German, they are given in parentheses:

| Setting | Meaning |
| --- | --- |
| IP address (*IP-Adresse*), port | Shown on the display of the battery. Best given a fixed address in your router. Leave empty to use only the portal |
| Extended (*Erweitert*) | More values over Modbus. Only switch it on from firmware Master V61 / Gateway V54, older batteries do not answer this request |
| Email (*E-Mail*), password (*Passwort*) | Login of the web portal, optional |
| Serial number (*Seriennummer*) | Only needed if the portal lists more than one battery |
| Every … seconds (*Alle … Sekunden*) | Time between two readings, at least 10, usually 60. The portal is asked once a minute at most |

Node-RED stores the login and the serial number encrypted, they are not part of an export.

## Values

`msg.payload`, power in W, positive = into the house:

| Value | Meaning | Modbus | Portal |
| --- | --- | --- | --- |
| `soc` | State of charge in % | yes | yes |
| `battery` | positive: discharging, negative: charging | yes | yes, preferred without `solar` over Modbus |
| `grid` | positive: import, negative: export | yes | yes, preferred without `solar` over Modbus |
| `status`, `statusCode` | `Aus` = off (1), `Ein` = on (2), `Verbunden` = connected (3), `Standby` (4) | yes | yes |
| `solar` | Production | extended, with the ADW200 smart meter | yes |
| `errors` | List of errors in German, empty = everything is fine | extended | yes |
| `cycles` | Charge cycles | no | yes |
| `temperature`, `gridFrequency`, `gridL1` to `gridL3`, `capacity`, `chargeAvailable`, `dischargeAvailable`, `socMin`, `socMax`, `cellVoltage`, `firmware` | °C, Hz, W, Wh, W, W, %, %, mV | extended | no |
| `house` | Consumption: `solar` + `battery` + `grid` | calculated | calculated |
| `updated` | Time of the reading. From the portal: last report of the battery (also in `portalUpdated`) | | |
| `sources` | Source of `soc`, `solar`, `battery`, `grid`, `temperature` and `cycles`: `Modbus` or `Portal` | | |

- **`solar`, `battery` and `grid` are never mixed.** The portal lags behind Modbus, in changing sun `house` would be off by thousands of watts. If Modbus does not deliver `solar`, all three come from the last report to the portal (`portalUpdated`), while `updated` stays the time of the Modbus reading. If that report is incomplete or older than 5 minutes, `battery` and `grid` come over Modbus, and `solar` and `house` are `null`.
- `solar`, `battery`, `grid` and `house` are `null` as long as they are unknown.
- A message to the input returns the last values once more, without a new request.
- If nobody answers, the node sends nothing and reports the outage once to *Catch* nodes.
- The values fit the card [node-red-dashboard-2-energy-flow](https://github.com/Zephalon/node-red-dashboard-2-energy-flow) as they are, see the example *energy-card*.

The examples are in the Node-RED menu under *Import → Examples*.

## Good to know

- **The battery copes with only a few connections** and does not close finished ones on its side. It is best to move other Modbus requests to this node.
- **The battery does not measure balcony solar.** It is missing in `solar`, and `house` turns out too low, down to 0 on sunny days. If you know its power, for example from a metering plug, add it to `solar` in the flow and calculate `house` again (`solar` + `battery` + `grid`), because `house` never drops below 0. The energy card calculates the consumption itself, there `solar` is enough.
- **The interface of the portal is unofficial** and can change at any time. After a refused login the node waits an hour, so that the account does not get locked.
- **The extended values are untested:** They follow the manual by SAX, but have not run on a battery with new firmware yet. The other Modbus values are tested on a real battery.

## Development

```bash
npm test
```

The tests run against a simulated battery and a simulated portal (`test/simulation.js`). There are no dependencies and no build. To try a local version, run `npm pack` and upload the `.tgz` under *Manage palette → Install*.

## License

[MIT](LICENSE)
