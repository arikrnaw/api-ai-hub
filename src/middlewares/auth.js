const config = require('../config')
const db = require('../database')
const { sha256, safeEqual } = require('../utils/crypto')
const { AppError } = require('../utils/errors')

const extractBearer = (req) => {
  const auth = String(req.get('authorization') || '')
  return auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
}

const requireAdminKey = (req, res, next) => {
  const expected = config.security.adminKey
  if (!expected) {
    return next(new AppError('SERVICE_UNAVAILABLE', {
      message: 'HUB_ADMIN_KEY belum dikonfigurasi pada server api-ai-hub.',
    }))
  }
  const provided = req.get('x-hub-admin-key') || req.get('x-internal-key') || extractBearer(req)
  if (!safeEqual(provided, expected)) {
    return next(new AppError('UNAUTHORIZED', { message: 'Admin key tidak valid.' }))
  }
  return next()
}

const requireAppKey = async (req, res, next) => {
  try {
    const provided = req.get('x-app-key') || extractBearer(req)
    if (!provided) {
      return next(new AppError('UNAUTHORIZED', { message: 'Header X-App-Key wajib diisi.' }))
    }

    // Izinkan juga admin key untuk pengujian cepat
    if (config.security.adminKey && safeEqual(provided, config.security.adminKey)) {
      req.appClient = {
        id: null,
        code: req.get('x-app-code') || 'admin',
        name: 'Hub Admin',
        allowed_providers: null,
        rate_limit_rpm: 600,
      }
      return next()
    }

    const app = await db('ai_apps')
      .where({ api_key_hash: sha256(provided), is_active: true })
      .first()

    if (!app) {
      return next(new AppError('UNAUTHORIZED', { message: 'App key tidak valid atau aplikasi nonaktif.' }))
    }

    req.appClient = app
    return next()
  } catch (err) {
    return next(err)
  }
}

module.exports = { requireAdminKey, requireAppKey }
