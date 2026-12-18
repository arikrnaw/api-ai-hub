const knex = require('knex')
const knexfile = require('./knexfile')

const db = knex(knexfile)

const ping = async () => {
  await db.raw('SELECT 1')
  return true
}

module.exports = db
module.exports.ping = ping
