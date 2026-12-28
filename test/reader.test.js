'use strict'
const assert = require('node:assert/strict')
const { afterEach, beforeEach, mock, test } = require('node:test')
const { setTimeout: sleep } = require('node:timers/promises')

const { Reader } = require('../lib/reader')
const simulation = require('./simulation')

let battery, portal, readers
beforeEach(async () => { [battery, portal, readers] = [await simulation.battery(), simulation.portal(), []] })
afterEach(() => { readers.forEach(reader => reader.close()); battery.stop(); mock.timers.reset() })

const create = (options = {}) => {
  const reader = new Reader({ host: '127.0.0.1', port: battery.port, email: 'a', password: 'right', fetch: portal.fetch, timeout: 200, pause: 0, ...options })
  readers.push(reader)
  return reader
}
const LOCAL = { email: '', password: '' }

test('Modbus wins, but without solar all three powers come from the portal', async () => {
  const { payload, problems } = await create().read()
  assert.deepEqual([payload.soc, payload.status, payload.statusCode, payload.cycles], [57, 'Verbunden', 3, 188])
  assert.deepEqual([payload.solar, payload.battery, payload.grid, payload.house], [3000, -1400, -900, 700])
  assert.deepEqual(payload.sources, { soc: 'Modbus', battery: 'Portal', grid: 'Portal', solar: 'Portal', cycles: 'Portal' })
  assert.deepEqual([problems, payload.errors], [{}, []])
})

test('old or incomplete report of the portal: Modbus only, solar and house unknown', async () => {
  const check = async () => {
    const { payload } = await create().read()
    assert.deepEqual([payload.solar, payload.battery, payload.grid, payload.house, payload.cycles], [null, -1500, -850, null, 188])
    assert.deepEqual(payload.sources, { soc: 'Modbus', battery: 'Modbus', grid: 'Modbus', cycles: 'Portal' })
  }
  portal.device.last_online_from = 400
  await check()
  Object.assign(portal.device, { last_online_from: 20, grid_power: null })
  await check()
})

test('without login: only Modbus, unknown values are null', async () => {
  const { payload } = await create(LOCAL).read()
  assert.deepEqual([payload.soc, payload.solar, payload.house, portal.logins], [57, null, null, 0])
})

test('without address: only the portal, with the time of the battery', async () => {
  const { payload } = await create({ host: '' }).read()
  assert.deepEqual([payload.soc, payload.house, battery.connections], [55, 700, 0])
  assert.ok(Math.abs(Date.now() - Date.parse(payload.updated) - 20000) < 1000)
})

test('neither address nor login', async () => {
  await assert.rejects(create({ ...LOCAL, host: '' }).read(), /fehlt/)
})

test('one connection for all readings, only reading requests, unit 100 never asked', async () => {
  const reader = create()
  for (let i = 0; i < 6; i++) await reader.read()
  assert.equal(battery.connections, 1)
  assert.ok(battery.requests.every(({ unit, code }) => unit === 64 && code === 3))
  assert.equal(portal.reads, 1)
})

test('closing leaves no connection behind on the battery', async () => {
  const reader = create(LOCAL)
  await reader.read()
  assert.equal(battery.open.size, 1)
  reader.close()
  await sleep(50)
  assert.deepEqual([battery.open.size, battery.resets], [0, 1])
})

test('closing during a reading opens no new connection', async () => {
  battery.sunspec = { ...simulation.SUNSPEC }
  const reader = create({ ...LOCAL, extended: true, pause: 60 })
  const reading = reader.read()
  await sleep(30)
  reader.close()
  await reading.catch(() => {})
  await sleep(50)
  assert.deepEqual([battery.connections, battery.open.size], [1, 0])
})

test('silent battery: portal instead, back again without restart', async () => {
  const reader = create()
  await reader.read()
  battery.isUp = false
  const { payload, problems } = await reader.read()
  assert.deepEqual([payload.soc, payload.sources.soc], [55, 'Portal'])
  assert.match(problems.Modbus.message, /antwortet nicht/)
  battery.isUp = true
  assert.equal((await reader.read()).payload.soc, 57)
})

test('battery not reachable at all', async () => {
  battery.stop()
  await assert.rejects(create(LOCAL).read(), /nicht erreichbar \(ECONNREFUSED\)/)
})

test('battery restarts: connects again at once', async () => {
  const reader = create(LOCAL)
  await reader.read()
  for (const socket of battery.open) socket.destroy()
  await sleep(30)
  assert.equal((await reader.read()).payload.soc, 57)
  assert.equal(battery.connections, 2)
})

test('extended values: scales, signs, errors', async () => {
  battery.sunspec = { ...simulation.SUNSPEC }
  const reader = create({ extended: true })
  const { payload } = await reader.read()
  assert.deepEqual([payload.solar, payload.temperature, payload.gridFrequency, payload.gridL1, payload.cellVoltage, payload.firmware], [3120, 23, 49.99, -1200, 3312, 'Master 61, Gateway 54'])
  assert.deepEqual([payload.battery, payload.grid, payload.house], [-1500, -850, 3120 - 1500 - 850])
  assert.deepEqual([payload.sources, payload.errors, payload.soc], [{ soc: 'Modbus', solar: 'Modbus', battery: 'Modbus', grid: 'Modbus', temperature: 'Modbus', cycles: 'Portal' }, [], 57])
  Object.assign(battery.sunspec, { 44: 10, 108: 3, 45: 65535 })
  const next = (await reader.read()).payload
  assert.deepEqual([next.errors, next.solar, next.battery, next.sources.battery], [['Netzspannung zu hoch', 'Übertemperatur'], 3000, -1400, 'Portal'])
})

test('extended on old firmware: asked once, then a pause', async () => {
  const reader = create({ ...LOCAL, extended: true })
  for (let i = 0; i < 3; i++) assert.equal((await reader.read()).payload.soc, 57)
  assert.equal(battery.requests.filter(({ unit }) => unit === 100).length, 1)
})

test('expired login is renewed once', async () => {
  const reader = create({ host: '' })
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await reader.read()
  portal.token = 2
  mock.timers.tick(61000)
  assert.equal((await reader.read()).problems.Portal, undefined)
  assert.equal(portal.logins, 2)
})

test('wrong password: one attempt an hour', async () => {
  const reader = create({ password: 'wrong' })
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  for (let i = 0; i < 10; i++) {
    assert.match((await reader.read()).problems.Portal.message, /Anmeldung abgelehnt/)
    mock.timers.tick(61000)
  }
  assert.equal(portal.logins, 1)
  mock.timers.tick(3600000)
  await reader.read()
  assert.equal(portal.logins, 2)
})

test('portal gone: last values for five minutes, then none', async () => {
  const reader = create()
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await reader.read()
  portal.isUp = false
  mock.timers.tick(120000)
  const { payload, problems } = await reader.read()
  assert.equal(payload.solar, 3000)
  assert.match(problems.Portal.message, /ENOTFOUND/)
  mock.timers.tick(300000)
  assert.equal((await reader.read()).payload.solar, null)
})

test('battery without connection to the portal: no old readings', async () => {
  portal.device.last_online_from = 4000
  const { payload } = await create({ host: '' }).read()
  assert.deepEqual([payload.soc, payload.solar, payload.cycles], [undefined, null, 188])
})

test('several batteries need the serial number', async () => {
  portal.extra = { SN2: { ...portal.device, SOC: 12 } }
  await assert.rejects(create({ host: '' }).read(), /Seriennummer/)
  assert.equal((await create({ host: '', serial: 'SN2' }).read()).payload.soc, 12)
})
