const path = require('path')
const config = require('../config')

module.exports = {
  client: 'pg',
  connection: config.db.connection,
  pool: config.db.pool,
  migrations: {
    directory: path.join(__dirname, 'migrations'),
    tableName: 'knex_migrations',
  },
}
