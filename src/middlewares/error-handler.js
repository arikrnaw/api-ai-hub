const logger = require('../utils/logger')
const { AppError } = require('../utils/errors')

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  if (err instanceof AppError) {
    return res.status(err.httpStatus).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        http_status: err.httpStatus,
        ...(err.details ? { details: err.details } : {}),
      },
      meta: { request_id: req.id || null },
    })
  }

  logger.error(`[${req.id}] ${req.method} ${req.originalUrl} -> ${err.stack || err.message}`)
  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Terjadi kesalahan internal pada AI Hub.',
      http_status: 500,
    },
    meta: { request_id: req.id || null },
  })
}
