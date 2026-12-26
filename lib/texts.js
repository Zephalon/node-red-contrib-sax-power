'use strict'
// As in the manual of the battery
const STATUS = { 1: 'Aus', 2: 'Ein', 3: 'Verbunden', 4: 'Standby' }

const statusText = (code) => ({ status: STATUS[code] ?? `Unbekannt (${code})`, statusCode: code })

module.exports = { statusText }
