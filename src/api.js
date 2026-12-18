const config = require('./config')
const app = require('./app')
const db = require('./database')
const logger = require('./utils/logger')

const server = app.listen(config.app.port, () => {
  logger.info(`${config.app.name} listening on port ${config.app.port} (${config.app.env})`)
})

let shuttingDown = false
const shutdown = (signal) => {
  if (shuttingDown) return
  shuttingDown = true
  logger.info(`${signal} diterima, menutup ${config.app.name}...`)
  server.close(async () => {
    await db.destroy().catch(() => {})
    logger.info('Server ditutup.')
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 15000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
