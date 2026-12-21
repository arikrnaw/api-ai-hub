const path = require('path')

require('dotenv').config({ path: path.join(__dirname, '../../.env') })

const str = (key, fallback = '') => {
  const v = process.env[key]
  return v === undefined || v === '' ? fallback : v
}
const num = (key, fallback) => {
  const v = Number(process.env[key])
  return Number.isFinite(v) && process.env[key] !== undefined && process.env[key] !== '' ? v : fallback
}
const bool = (key, fallback = false) => {
  const v = process.env[key]
  if (v === undefined || v === '') return fallback
  return ['true', '1', 'yes'].includes(String(v).toLowerCase())
}
const list = (key, fallback = []) => {
  const v = process.env[key]
  if (!v) return fallback
  return String(v).split(',').map((s) => s.trim()).filter(Boolean)
}

const env = str('NODE_ENV', 'development')
const isProduction = env === 'production'

const dbConnection = str('DATABASE_URL')
  ? { connectionString: str('DATABASE_URL'), ssl: bool('DB_SSL', false) ? { rejectUnauthorized: false } : false }
  : {
    host: str('DB_HOST', 'localhost'),
    port: num('DB_PORT', 5432),
    user: str('DB_USER', 'postgres'),
    password: str('DB_PASSWORD', ''),
    database: str('DB_NAME', 'ai_hub'),
    ssl: bool('DB_SSL', false) ? { rejectUnauthorized: false } : false,
  }

const config = {
  app: {
    name: str('APP_NAME', 'api-ai-hub'),
    env,
    isProduction,
    port: num('PORT', 9090),
    timezone: str('TZ', 'Asia/Jakarta'),
    jsonLimit: str('JSON_LIMIT', '12mb'),
    corsOrigins: list('CORS_ORIGINS', ['*']),
  },

  db: {
    client: 'pg',
    connection: { ...dbConnection, application_name: str('APP_NAME', 'api-ai-hub') },
    pool: {
      min: num('DB_POOL_MIN', 0),
      max: num('DB_POOL_MAX', 10),
    },
  },

  security: {
    adminKey: str('HUB_ADMIN_KEY', ''),
    encKey: str('HUB_ENC_KEY', ''),
  },

  ai: {
    timeoutMs: num('AI_TIMEOUT_MS', 30000),
    envProviders: {
      gemini: {
        apiKey: str('GEMINI_API_KEY', ''),
        model: str('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
      },
      openai: {
        apiKey: str('OPENAI_API_KEY', ''),
        model: str('OPENAI_MODEL', 'gpt-4o-mini'),
      },
      groq: {
        apiKey: str('GROQ_API_KEY', ''),
        model: str('GROQ_MODEL', 'llama-3.3-70b-versatile'),
        audioModel: str('GROQ_AUDIO_MODEL', 'whisper-large-v3-turbo'),
      },
      deepseek: {
        apiKey: str('DEEPSEEK_API_KEY', ''),
        model: str('DEEPSEEK_MODEL', 'deepseek-chat'),
      },
    },
  },

  waha: {
    baseUrl: str('WAHA_BASE_URL', '').replace(/\/+$/, ''),
    apiKey: str('WAHA_API_KEY', ''),
    session: str('WAHA_SESSION', 'default'),
  },
}

if (isProduction && !config.security.adminKey) {
  throw new Error('HUB_ADMIN_KEY wajib diisi saat NODE_ENV=production')
}

module.exports = config
