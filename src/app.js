const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const compression = require('compression')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
const config = require('./config')
const db = require('./database')
const requestId = require('./middlewares/request-id')
const errorHandler = require('./middlewares/error-handler')
const { ok } = require('./utils/response')
const { AppError } = require('./utils/errors')

const app = express()
app.set('trust proxy', 1)

app.use(requestId)
app.use(helmet())
app.use(cors({
  origin: config.app.corsOrigins.includes('*') ? true : config.app.corsOrigins,
  credentials: true,
}))
app.use(compression())
app.use(express.json({ limit: config.app.jsonLimit }))
app.use(morgan('dev'))

app.get('/', (req, res) => ok(res, {
  name: config.app.name,
  env: config.app.env,
  uptime_seconds: Math.round(process.uptime()),
  server_time: new Date().toISOString(),
}))

app.get('/health/live', (req, res) => ok(res, { status: 'live' }))
app.get('/health/ready', async (req, res, next) => {
  try {
    await db.ping()
    return ok(res, { status: 'ready', postgres: 'up' })
  } catch (err) {
    return next(new AppError('SERVICE_UNAVAILABLE', { message: `DB not ready: ${err.message}` }))
  }
})

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
})

app.use('/api/v1', apiLimiter)
app.use('/api/v1/ai', require('./modules/ai'))
app.use('/api/v1/wa', require('./modules/whatsapp'))
app.use('/api/v1/admin', require('./modules/admin'))

app.use((req, res, next) => next(new AppError('NOT_FOUND', {
  message: `Route ${req.method} ${req.originalUrl} tidak ditemukan.`,
})))

app.use(errorHandler)

module.exports = app
