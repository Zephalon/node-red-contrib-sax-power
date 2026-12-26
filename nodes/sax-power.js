const { Reader } = require('../lib/reader')

const MIN_INTERVAL = 10 // s

module.exports = function (RED) {
  /** Reads for all its nodes, so that the battery sees only one connection */
  function BatteryNode (config) {
    RED.nodes.createNode(this, config)
    const interval = Math.max(MIN_INTERVAL, Number(config.interval) || 60) * 1000
    const reader = new Reader({
      ...this.credentials,
      host: config.host?.trim(),
      port: Number(config.port) || 502,
      extended: config.extended,
    })
    const listeners = new Set()
    const reported = {}
    let timer, last
    let isClosed = false

    // Only when a problem starts, not with every reading
    const report = (source, error) => {
      if (error && reported[source] !== error.message) this.warn(`${source}: ${error.message}`)
      reported[source] = error?.message
    }

    const run = async () => {
      const start = Date.now()
      let result
      try {
        result = await reader.read()
        for (const source of ['Modbus', 'Portal']) report(source, result.problems[source])
      } catch (error) {
        result = { error }
      }
      if (isClosed) return
      last = result
      for (const listener of listeners) listener(result)
      timer = setTimeout(run, Math.max(0, start + interval - Date.now()))
    }

    this.subscribe = (listener) => {
      listeners.add(listener)
      if (last) listener(last)
      else timer ??= setTimeout(run, 0)
    }
    this.unsubscribe = (listener) => listeners.delete(listener)
    this.latest = () => last

    this.on('close', () => {
      isClosed = true
      clearTimeout(timer)
      reader.close()
    })
  }
  RED.nodes.registerType('sax-power-battery', BatteryNode, {
    credentials: { email: { type: 'text' }, password: { type: 'password' }, serial: { type: 'text' } },
  })

  function SaxPowerNode (config) {
    RED.nodes.createNode(this, config)
    const battery = RED.nodes.getNode(config.battery)
    if (!battery) return this.status({ fill: 'red', shape: 'ring', text: 'Speicher fehlt' })
    this.status({ fill: 'grey', shape: 'ring', text: 'liest …' })

    let hasFailed = false
    const onReading = ({ payload, problems, error }) => {
      if (error) {
        this.status({ fill: 'red', shape: 'ring', text: error.message })
        if (!hasFailed) this.error(error.message, { error }) // for catch nodes, once per outage
      } else {
        const problem = Object.keys(problems)[0]
        const text = problem ? `${problem}: ${problems[problem].message}` : [payload.soc !== undefined && `${payload.soc} %`, payload.status].filter(Boolean).join(' · ')
        this.status({ fill: problem ? 'yellow' : 'green', shape: 'dot', text })
        this.send({ topic: 'sax-power', payload })
      }
      hasFailed = Boolean(error)
    }
    battery.subscribe(onReading)

    // Repeats the last reading without asking the battery
    this.on('input', (msg, send, done) => {
      const payload = battery.latest()?.payload
      if (payload) send({ ...msg, payload })
      done()
    })
    this.on('close', () => battery.unsubscribe(onReading))
  }
  RED.nodes.registerType('sax-power', SaxPowerNode)
}
