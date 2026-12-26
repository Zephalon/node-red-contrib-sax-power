'use strict'
const net = require('node:net')

const TIMEOUT = 4000 // ms, refreshing its display blocks the battery for up to 3 seconds
const READ = 3 // the only function used, nothing is ever written

/**
 * Modbus TCP for one request at a time.
 *
 * Keeps a single connection open: the battery never closes its side, a new one per reading would pile up there.
 */
class Modbus {
  constructor (host, port, timeout = TIMEOUT) {
    Object.assign(this, { host, port, timeout, socket: null, hasEnded: false })
  }

  /** The registers as unsigned numbers. Closes the connection on any error, a late answer would be taken for the next one. */
  async read (unit, address, count) {
    try {
      if (!this.socket) await this.connect()
      const request = Buffer.alloc(12)
      for (const [offset, value] of [[0, 1], [4, 6], [8, address], [10, count]]) request.writeUInt16BE(value, offset)
      request.writeUInt8(unit, 6)
      request.writeUInt8(READ, 7)
      const answer = this.wait('data', collect())
      this.socket.write(request)
      const body = await answer
      if (body[0] !== READ || body[1] !== 2 * count) throw new Error(`Speicher lehnt Register ${address} von Einheit ${unit} ab`)
      return Array.from({ length: count }, (_, index) => body.readUInt16BE(2 + 2 * index))
    } catch (error) {
      this.close()
      throw error
    }
  }

  async connect () {
    if (this.hasEnded) throw new Error('Verbindung ist beendet')
    const socket = this.socket = net.connect({ host: this.host, port: this.port })
    socket.on('error', () => {}) // reported by wait()
    socket.on('close', () => { if (this.socket === socket) this.socket = null })
    await this.wait('connect', () => true)
  }

  /** Resolves with the first result of take(), rejects if the battery hangs up or stays silent */
  wait (event, take) {
    const { socket, timeout } = this
    return new Promise((resolve, reject) => {
      const settle = (callback, value) => {
        clearTimeout(timer)
        socket.off(event, onEvent).off('error', onError).off('close', onClose)
        callback(value)
      }
      const onEvent = (data) => { const result = take(data); if (result) settle(resolve, result) }
      const onError = (error) => settle(reject, new Error(`Speicher nicht erreichbar (${error.code})`))
      const onClose = () => settle(reject, new Error('Speicher hat die Verbindung beendet'))
      const timer = setTimeout(() => settle(reject, new Error('Speicher antwortet nicht')), timeout)
      socket.on(event, onEvent).on('error', onError).on('close', onClose)
    })
  }

  /** With a reset, it frees the connection on the side of the battery as well */
  close () {
    const socket = this.socket
    this.socket = null
    if (socket?.connecting) socket.destroy()
    else socket?.resetAndDestroy()
  }

  /** Closes for good, also if a reading is still running */
  end () {
    this.hasEnded = true
    this.close()
  }
}

/** Puts the packets of one answer together and returns its body once it is complete */
function collect () {
  let data = Buffer.alloc(0)
  return (part) => {
    data = Buffer.concat([data, part])
    if (data.length < 9 || data.length < 6 + data.readUInt16BE(4)) return null
    return data.subarray(7)
  }
}

module.exports = { Modbus }
