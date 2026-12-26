'use strict'
// A battery (Modbus TCP) and the web portal, close to what the real ones answer
const net = require('node:net')

const u16 = (value) => value & 0xFFFF
const SUNSPEC = {
  0: 21365, 1: 28243, 11: 61, 12: 54, 41: 23, 42: 0, 44: 0, 45: 312, 46: 1, 70: 4999, 71: u16(-2), 73: u16(-120), 74: 30, 75: 5, 76: 1,
  97: 7680, 98: 2484, 99: 4600, 100: 100, 101: 0, 108: 0, 109: 3312, 110: 0, 111: 0, 112: 0, 114: 0,
}

async function battery () {
  const state = { basic: [3, 57, 16384 - 1500, 16384 - 850], sunspec: null, isUp: true, requests: [], connections: 0, resets: 0, open: new Set() }
  const server = net.createServer({ allowHalfOpen: true }, (socket) => { // like the real one: never closes its side
    state.connections++
    state.open.add(socket)
    socket.on('error', (error) => { if (error.code === 'ECONNRESET') state.resets++ })
    socket.on('close', () => state.open.delete(socket))
    socket.on('data', (data) => {
      const [unit, code, address, count] = [data[6], data[7], data.readUInt16BE(8), data.readUInt16BE(10)]
      state.requests.push({ unit, code, address })
      if (!state.isUp) return
      const registers = unit === 64 ? state.basic : unit === 100 && state.sunspec ? Array.from({ length: count }, (_, i) => state.sunspec[address + i] ?? 0) : null
      if (!registers) return // an unknown unit gets no answer
      const answer = Buffer.alloc(9 + 2 * count)
      data.copy(answer, 0, 0, 4)
      answer.writeUInt16BE(3 + 2 * count, 4)
      answer.set([unit, code, 2 * count], 6)
      registers.forEach((value, index) => answer.writeUInt16BE(value, 9 + 2 * index))
      socket.write(answer.subarray(0, 5))
      setTimeout(() => socket.write(answer.subarray(5)), 5) // in two packets
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  state.port = server.address().port
  state.stop = () => { for (const socket of state.open) socket.destroy(); server.close() }
  return state
}

function portal () {
  const state = {
    device: { SOC: 55, battery_power: -1400, grid_power: -900, PV_power: 3000, data_cycle: 188, battery_status: 3, last_online_from: 20, data_hw: 0, data_na_schutz: '' },
    password: 'right', token: 1, logins: 0, reads: 0, isUp: true, extra: {},
  }
  const reply = (status, body) => ({ status, ok: status < 400, json: async () => body })
  state.fetch = async (url, { headers, body }) => {
    if (!state.isUp) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    if (url.endsWith('/token/')) {
      state.logins++
      return JSON.parse(body).password === state.password ? reply(200, { access: `t${state.token}` }) : reply(401, {})
    }
    state.reads++
    return headers.Authorization === `Bearer t${state.token}` ? reply(200, { data: [{ SN1: { ...state.device } }, state.extra] }) : reply(401, {})
  }
  return state
}

module.exports = { battery, portal, SUNSPEC, u16 }
