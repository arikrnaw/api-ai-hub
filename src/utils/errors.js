const STATUS_MAP = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 422,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UPSTREAM_ERROR: 502,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
}

class AppError extends Error {
  constructor(code, { message, details, httpStatus } = {}) {
    super(message || code)
    this.name = 'AppError'
    this.code = code
    this.details = details || null
    this.httpStatus = httpStatus || STATUS_MAP[code] || 500
  }
}

module.exports = { AppError }
