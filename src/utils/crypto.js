const crypto = require('crypto')
const config = require('../config')
const logger = require('./logger')

let cachedKey = null

const getKey = () => {
  if (cachedKey) return cachedKey
  const raw = config.security.encKey
  if (!raw) {
    logger.warn('HUB_ENC_KEY kosong — memakai key development (WAJIB isi di production!)')
    cachedKey = crypto.createHash('sha256').update('dev-only-ai-hub-enc-key').digest()
    return cachedKey
  }
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    cachedKey = Buffer.from(raw, 'hex')
    return cachedKey
  }
  const buf = Buffer.from(raw, 'base64')
  if (buf.length === 32) {
    cachedKey = buf
    return cachedKey
  }
  cachedKey = crypto.createHash('sha256').update(raw).digest()
  return cachedKey
}

const encrypt = (plain) => {
  if (plain === undefined || plain === null || plain === '') return null
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv)
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')
}

const decrypt = (encoded) => {
  if (!encoded) return ''
  try {
    const buf = Buffer.from(String(encoded), 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(12, 28))
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

const sha256 = (value) => crypto.createHash('sha256').update(String(value || '')).digest('hex')

const safeEqual = (a, b) => {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  if (!ba.length || ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

const generateAppKey = (appCode) => {
  const cleanCode = String(appCode || 'app').replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase()
  const raw = `aihub_${cleanCode}_${crypto.randomBytes(20).toString('hex')}`
  const prefix = `${raw.slice(0, 16)}...${raw.slice(-4)}`
  return { raw, hash: sha256(raw), prefix }
}

module.exports = {
  encrypt,
  decrypt,
  sha256,
  safeEqual,
  generateAppKey,
}
