'use strict'
const { Battery } = require('./battery')
const { Portal, REPORT_MAX_AGE } = require('./portal')

const POWERS = ['solar', 'battery', 'grid']
const SOURCED = ['soc', ...POWERS, 'temperature', 'cycles'] // named in sources, the rest is only supplementary

/** Modbus in the home network first, the web portal only fills the gaps. The three powers never come from both */
class Reader {
  constructor ({ host, email, password, ...options }) {
    this.battery = host ? new Battery({ host, ...options }) : null
    this.portal = email && password ? new Portal({ email, password, ...options }) : null
  }

  /** { payload, problems: { Modbus: Error, Portal: Error } }, throws only if there is nothing to show */
  async read () {
    if (!this.battery && !this.portal) throw new Error('Adresse des Speichers oder Zugang zum Portal fehlt')
    const problems = {}
    let local = {}
    try {
      if (this.battery) local = { ...await this.battery.read(), updated: new Date().toISOString() }
    } catch (error) {
      problems.Modbus = error
    }
    const remote = await this.portal?.read('solar' in local) ?? {}
    if (this.portal?.error) problems.Portal = this.portal.error
    if (!Object.keys(local).length && !Object.keys(remote).length) throw problems.Modbus ?? problems.Portal
    return { payload: combine(local, remote), problems }
  }

  close () {
    this.battery?.close()
  }
}

const without = (values, names) => Object.fromEntries(Object.entries(values).filter(([name]) => !names.includes(name)))

function combine (local, remote) {
  if (Object.keys(local).length && !('solar' in local)) {
    // The portal lags behind Modbus: in changing sun a sum of both can be off by thousands of watts
    const isRecent = Date.now() - Date.parse(remote.portalUpdated) < REPORT_MAX_AGE
    if (isRecent && POWERS.every(name => name in remote)) local = without(local, POWERS)
    else remote = without(remote, POWERS) // an unknown consumption is better than a wrong one
  }
  const values = { ...remote, ...local }
  for (const name of POWERS) values[name] ??= null // unknown is not 0
  const isKnown = POWERS.every(name => values[name] !== null)
  values.house = isKnown ? Math.max(0, POWERS.reduce((sum, name) => sum + values[name], 0)) : null
  values.updated ??= remote.portalUpdated
  values.sources = {}
  for (const [source, own] of [['Portal', remote], ['Modbus', local]]) {
    for (const name of SOURCED) if (name in own) values.sources[name] = source
  }
  return values
}

module.exports = { Reader }
