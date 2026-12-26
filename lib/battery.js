'use strict'
const { setTimeout: sleep } = require('node:timers/promises')
const { Modbus } = require('./modbus')
const { statusText } = require('./texts')

/*
 * Two register sets exist:
 *   unit 64   basic mode of every firmware: status, state of charge, battery and grid power
 *   unit 100  SunSpec, from firmware Master V61 / Gateway V54: solar, temperature, phases and more
 *
 * The battery does not refuse an unknown unit, it just never answers. That is why unit 100 is only read on request
 * and, if it stays silent, tried again only once an hour.
 */
const RETRY_PAUSE = 3600000 // ms
const REQUEST_PAUSE = 500 // ms, recommended by SAX

const BASIC = { unit: 64, address: 45, count: 4, offset: 16384 }
const SUNSPEC = { unit: 100, id: [21365, 28243], blocks: [[0, 47], [54, 38], [95, 20]] } // "SunS", [address, count]

// name: [address, address of the scale factor, signed]. What the basic mode has as well is left out on purpose.
const VALUES = {
  temperature: [41, 42, true], // °C, warmest cell
  solar: [45, 46],
  gridFrequency: [70, 71],
  gridL1: [73, 76, true],
  gridL2: [74, 76, true],
  gridL3: [75, 76, true],
  capacity: [97, 110], // Wh
  chargeAvailable: [98, 111], // W
  dischargeAvailable: [99, 111], // W
  socMax: [100, 112],
  socMin: [101, 112],
  cellVoltage: [109, 114], // mV
}
const EVENTS = {
  44: { 4: 'Insel-Fehler', 8: 'Netzfrequenz zu hoch', 9: 'Netzfrequenz zu niedrig', 10: 'Netzspannung zu hoch', 11: 'Netzspannung zu niedrig', 15: 'Hardwarefehler' },
  108: { 3: 'Übertemperatur', 4: 'Untertemperatur' },
}
const MISSING = [-32768, 65535] // SunSpec markers for a missing reading, signed and unsigned

class Battery {
  constructor ({ host, port = 502, extended = false, timeout, pause = REQUEST_PAUSE }) {
    this.modbus = new Modbus(host, port, timeout)
    Object.assign(this, { extended, pause, hasAnswered: false, retryAt: 0 })
  }

  /** All values the battery offers. Power in W, positive = into the house. */
  async read () {
    const [status, soc, battery, grid] = await this.modbus.read(BASIC.unit, BASIC.address, BASIC.count)
    const values = { ...statusText(status), soc, battery: battery - BASIC.offset, grid: grid - BASIC.offset }
    if (!this.extended || Date.now() < this.retryAt) return values
    try {
      Object.assign(values, await this.sunspec())
      this.hasAnswered = true
    } catch (error) {
      if (!this.hasAnswered) this.retryAt = Date.now() + RETRY_PAUSE // a single missed answer is no reason to pause later
    }
    return values
  }

  async sunspec () {
    const registers = {}
    for (const [address, count] of SUNSPEC.blocks) {
      await sleep(this.pause)
      const block = await this.modbus.read(SUNSPEC.unit, address, count)
      block.forEach((value, index) => { registers[address + index] = value })
    }
    if (SUNSPEC.id.some((value, address) => registers[address] !== value)) throw new Error('Keine SunSpec-Kennung')

    const values = {}
    for (const [name, [address, scale, isSigned]] of Object.entries(VALUES)) {
      const raw = isSigned ? signed(registers[address]) : registers[address]
      if (!MISSING.includes(raw)) values[name] = Number((raw * 10 ** signed(registers[scale])).toFixed(2))
    }
    const errors = Object.entries(EVENTS).filter(([address]) => registers[address]).map(([address, names]) => names[registers[address]] ?? `Fehler ${registers[address]}`)
    return { ...values, errors, firmware: `Master ${registers[11]}, Gateway ${registers[12]}` }
  }

  close () {
    this.modbus.end()
  }
}

const signed = (value) => value > 32767 ? value - 65536 : value

module.exports = { Battery }
