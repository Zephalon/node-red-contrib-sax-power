'use strict'
const { statusText } = require('./texts')

// Unofficial, this is what the web portal itself uses
const BASE = 'https://webserver.sax-power.net/api/auth'
const TIMEOUT = 30000 // ms
const OFFLINE = 600 // s, the portal hides the live values from then on, too
const INTERVAL = 60000 // ms between two requests
const INTERVAL_COMPLETE = 3600000 // once Modbus delivers solar, only the cycles are left
const MAX_AGE = 5 // in intervals, older values are dropped
const LOGIN_PAUSE = 3600000 // ms after a refused login, so that a wrong password does not lock the account

const VALUES = { SOC: 'soc', battery_power: 'battery', grid_power: 'grid', PV_power: 'solar' }
const ERRORS = {
  data_hw: 'Hardwarefehler',
  data_bat: 'Akkufehler',
  data_relay: 'Relaisfehler',
  data_sm1: 'Keine Verbindung zum Smartmeter',
  data_sm2: 'Smartmeter falsch angeschlossen',
  ...Object.fromEntries(['i', 'i1', 'i2', 'm', 'u'].map(key => [`data_${key}`, `Meldung ${key}`])), // not documented
}

class LoginError extends Error {}

class Portal {
  constructor ({ email, password, serial, fetch = globalThis.fetch }) {
    Object.assign(this, { email, password, serial, fetch, token: null, values: {}, error: null, readAt: -Infinity, nextAt: 0 })
  }

  /** The last values, renewed when due. complete: Modbus already delivers everything that changes quickly. */
  async read (complete) {
    const now = Date.now()
    const interval = complete ? INTERVAL_COMPLETE : INTERVAL
    if (now >= Math.min(this.nextAt, this.error ? Infinity : this.readAt + interval)) {
      try {
        this.values = await this.live()
        Object.assign(this, { error: null, readAt: now, nextAt: now + interval })
      } catch (error) {
        Object.assign(this, { error, nextAt: now + (error instanceof LoginError ? LOGIN_PAUSE : interval) })
      }
    }
    return now - this.readAt < MAX_AGE * interval ? this.values : {}
  }

  async live () {
    const response = await this.request()
    const devices = Object.assign({}, ...(response.data ?? []))
    const serials = Object.keys(devices)
    if (!this.serial && serials.length > 1) throw new Error('Mehrere Speicher im Portal, bitte die Seriennummer eintragen')
    const device = devices[this.serial || serials[0]]
    if (!device) throw new Error('Speicher im Portal nicht gefunden, bitte die Seriennummer prüfen')

    const age = device.last_online_from || 0
    const values = { cycles: device.data_cycle, portalUpdated: new Date(Date.now() - age * 1000).toISOString() }
    if (age < OFFLINE) {
      for (const [key, name] of Object.entries(VALUES)) values[name] = device[key]
      Object.assign(values, statusText(device.battery_status))
      values.errors = Object.keys(ERRORS).filter(key => device[key]).map(key => ERRORS[key]).concat(device.data_na_schutz || [])
    }
    return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined))
  }

  async request () {
    const isNew = !this.token
    if (isNew) await this.login()
    const response = await this.send('/data/', { headers: { Authorization: `Bearer ${this.token}` } })
    if (response.ok) return response.json()
    this.token = null
    if (response.status === 401 && !isNew) return this.request() // the login has expired
    throw new Error(`Abruf fehlgeschlagen (HTTP ${response.status})`)
  }

  async login () {
    const response = await this.send('/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
    })
    if ([400, 401, 403].includes(response.status)) throw new LoginError('Anmeldung abgelehnt, bitte E-Mail und Passwort prüfen')
    this.token = response.ok && (await response.json()).access
    if (!this.token) throw new Error(`Anmeldung fehlgeschlagen (HTTP ${response.status})`)
  }

  async send (path, options) {
    try {
      return await this.fetch(BASE + path, { ...options, signal: AbortSignal.timeout(TIMEOUT) })
    } catch (error) {
      throw new Error(`Portal nicht erreichbar (${error.cause?.code ?? error.name})`)
    }
  }
}

module.exports = { Portal, REPORT_MAX_AGE: MAX_AGE * INTERVAL }
