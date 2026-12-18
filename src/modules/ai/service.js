const config = require('../../config')
const db = require('../../database')
const { decrypt } = require('../../utils/crypto')
const logger = require('../../utils/logger')
const { AppError } = require('../../utils/errors')
const engine = require('./providers.engine')

const ENV_PROVIDER_DEFAULTS = {
  gemini: {
    name: 'Google Gemini',
    driver: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    default_model: config.ai.envProviders.gemini.model,
    vision_model: config.ai.envProviders.gemini.model,
    audio_model: config.ai.envProviders.gemini.model,
    supports_vision: true,
    supports_audio: true,
    supports_tools: true,
  },
  openai: {
    name: 'OpenAI',
    driver: 'openai_compat',
    base_url: 'https://api.openai.com/v1',
    default_model: config.ai.envProviders.openai.model,
    vision_model: config.ai.envProviders.openai.model,
    audio_model: 'whisper-1',
    supports_vision: true,
    supports_audio: true,
    supports_tools: true,
  },
  groq: {
    name: 'Groq',
    driver: 'openai_compat',
    base_url: 'https://api.groq.com/openai/v1',
    default_model: config.ai.envProviders.groq.model,
    vision_model: 'meta-llama/llama-4-scout-17b-16e-instruct',
    audio_model: config.ai.envProviders.groq.audioModel,
    supports_vision: true,
    supports_audio: true,
    supports_tools: true,
  },
  deepseek: {
    name: 'DeepSeek',
    driver: 'openai_compat',
    base_url: 'https://api.deepseek.com/v1',
    default_model: config.ai.envProviders.deepseek.model,
    vision_model: null,
    audio_model: null,
    supports_vision: false,
    supports_audio: false,
    supports_tools: true,
  },
}

const logUsage = async (entry) => {
  try {
    await db('ai_usage_logs').insert({
      app_id: entry.app?.id || null,
      app_code: entry.app?.code || 'system',
      operation: entry.operation,
      provider_code: entry.provider_code || null,
      model: entry.model || null,
      key_source: entry.key_source || 'hub',
      status: entry.status || 'success',
      prompt_tokens: entry.usage?.prompt_tokens ?? null,
      completion_tokens: entry.usage?.completion_tokens ?? null,
      total_tokens: entry.usage?.total_tokens ?? null,
      latency_ms: entry.latency_ms || 0,
      fallback_used: Boolean(entry.fallback_used),
      error_message: entry.error_message ? String(entry.error_message).slice(0, 1000) : null,
    })
  } catch (err) {
    logger.warn(`Gagal menulis ai_usage_logs: ${err.message}`)
  }
}

/**
 * Susun kandidat provider terurut berdasarkan:
 * 1. BYOK dari request (jika project/user mengirim api_key sendiri)
 * 2. Provider aktif di tabel `ai_providers` (diurutkan by priority, fallback API key ke env jika DB kosong)
 * 3. Filter kapabilitas (vision / audio / tools) & allowed_providers milik app
 */
const resolveProviderCandidates = async ({
  app,
  byok = null,
  preferredProvider = null,
  requireVision = false,
  requireAudio = false,
  requireTools = false,
}) => {
  const candidates = []

  // 1. BYOK per-request (prioritas tertinggi bila diisi)
  if (byok?.api_key) {
    const code = String(byok.provider || 'gemini').toLowerCase()
    const preset = ENV_PROVIDER_DEFAULTS[code] || ENV_PROVIDER_DEFAULTS.openai
    candidates.push({
      code,
      driver: byok.driver || preset.driver,
      base_url: byok.base_url || preset.base_url,
      api_key: String(byok.api_key).trim(),
      default_model: byok.model || preset.default_model,
      vision_model: byok.vision_model || byok.model || preset.vision_model,
      audio_model: byok.audio_model || preset.audio_model,
      supports_vision: preset.supports_vision,
      supports_audio: preset.supports_audio,
      supports_tools: preset.supports_tools,
      key_source: 'byok',
    })
  }

  // 2. Provider terpusat dari DB + fallback env
  const rows = await db('ai_providers').where({ is_enabled: true }).orderBy('priority', 'asc')
  const allowedList = Array.isArray(app?.allowed_providers) && app.allowed_providers.length
    ? new Set(app.allowed_providers.map((x) => String(x).toLowerCase()))
    : null

  const dbCandidates = []
  rows.forEach((row) => {
    if (allowedList && !allowedList.has(row.code)) return
    const dbKey = decrypt(row.api_key_enc)
    const envKey = config.ai.envProviders[row.code]?.apiKey || ''
    const resolvedKey = dbKey || envKey
    if (!resolvedKey) return
    dbCandidates.push({
      code: row.code,
      driver: row.driver,
      base_url: row.base_url,
      api_key: resolvedKey,
      default_model: row.default_model,
      vision_model: row.vision_model,
      audio_model: row.audio_model,
      supports_vision: Boolean(row.supports_vision),
      supports_audio: Boolean(row.supports_audio),
      supports_tools: Boolean(row.supports_tools),
      key_source: dbKey ? 'hub' : 'env',
    })
  })

  if (preferredProvider) {
    const pref = String(preferredProvider).toLowerCase()
    dbCandidates.sort((a, b) => {
      if (a.code === pref && b.code !== pref) return -1
      if (b.code === pref && a.code !== pref) return 1
      return 0
    })
  }

  candidates.push(...dbCandidates)

  return candidates.filter((p) => {
    if (requireVision && !p.supports_vision) return false
    if (requireAudio && !p.supports_audio) return false
    if (requireTools && !p.supports_tools) return false
    return true
  })
}

const chat = async ({
  app,
  systemPrompt = '',
  messages = [],
  mediaList = [],
  tools = [],
  responseFormat = 'text',
  temperature = 0.4,
  maxTokens,
  byok = null,
  preferredProvider = null,
}) => {
  const hasMedia = Array.isArray(mediaList) && mediaList.length > 0
  const hasTools = Array.isArray(tools) && tools.length > 0
  const candidates = await resolveProviderCandidates({
    app,
    byok,
    preferredProvider,
    requireVision: hasMedia,
    requireTools: hasTools,
  })

  if (!candidates.length) {
    throw new AppError('SERVICE_UNAVAILABLE', {
      message: 'Belum ada provider AI aktif yang cocok. Atur API Key Gemini/OpenAI/Groq di AI Hub atau .env.',
    })
  }

  const errors = []
  for (let i = 0; i < candidates.length; i += 1) {
    const provider = candidates[i]
    const started = Date.now()
    try {
      const result = await engine.invokeChat({
        provider,
        systemPrompt,
        messages,
        mediaList,
        tools,
        responseFormat,
        temperature,
        maxTokens,
      })
      const latencyMs = Date.now() - started
      const fallbackUsed = i > 0

      await logUsage({
        app,
        operation: responseFormat === 'json' ? 'json' : 'chat',
        provider_code: result.provider,
        model: result.model,
        key_source: provider.key_source,
        status: 'success',
        usage: result.usage,
        latency_ms: latencyMs,
        fallback_used: fallbackUsed,
      })

      return {
        ...result,
        key_source: provider.key_source,
        fallback_used: fallbackUsed,
        latency_ms: latencyMs,
      }
    } catch (err) {
      const latencyMs = Date.now() - started
      logger.warn(`AI Hub [${provider.code}/${provider.key_source}] gagal: ${err.message}`)
      errors.push({ provider: provider.code, error: err.message })
      await logUsage({
        app,
        operation: responseFormat === 'json' ? 'json' : 'chat',
        provider_code: provider.code,
        model: provider.default_model,
        key_source: provider.key_source,
        status: 'failed',
        latency_ms: latencyMs,
        fallback_used: i > 0,
        error_message: err.message,
      })
    }
  }

  throw new AppError('UPSTREAM_ERROR', {
    message: 'Semua provider AI gagal merespons.',
    details: errors,
  })
}

const generateJson = async (params) => {
  const res = await chat({ ...params, responseFormat: 'json' })
  let parsed = null
  try {
    parsed = JSON.parse(engine.cleanJsonText(res.text))
  } catch (err) {
    throw new AppError('UPSTREAM_ERROR', {
      message: 'Provider AI tidak mengembalikan JSON yang valid.',
      details: { provider: res.provider, raw: res.text.slice(0, 400) },
    })
  }
  return { ...res, parsed }
}

const transcribeAudio = async ({
  app,
  base64,
  mimeType = 'audio/ogg',
  language = 'id',
  byok = null,
  preferredProvider = null,
}) => {
  if (!base64) throw new AppError('VALIDATION_ERROR', { message: 'base64 audio wajib diisi.' })
  const candidates = await resolveProviderCandidates({
    app,
    byok,
    preferredProvider,
    requireAudio: true,
  })

  if (!candidates.length) {
    throw new AppError('SERVICE_UNAVAILABLE', {
      message: 'Belum ada provider AI Audio (Gemini/OpenAI/Groq) yang aktif.',
    })
  }

  const errors = []
  for (let i = 0; i < candidates.length; i += 1) {
    const provider = candidates[i]
    const started = Date.now()
    try {
      const result = await engine.invokeTranscribe({
        provider, base64, mimeType, language,
      })
      const latencyMs = Date.now() - started
      await logUsage({
        app,
        operation: 'transcribe',
        provider_code: result.provider,
        model: result.model,
        key_source: provider.key_source,
        status: 'success',
        usage: result.usage,
        latency_ms: latencyMs,
        fallback_used: i > 0,
      })
      return {
        ...result,
        key_source: provider.key_source,
        fallback_used: i > 0,
        latency_ms: latencyMs,
      }
    } catch (err) {
      const latencyMs = Date.now() - started
      logger.warn(`AI Hub Audio [${provider.code}] gagal: ${err.message}`)
      errors.push({ provider: provider.code, error: err.message })
      await logUsage({
        app,
        operation: 'transcribe',
        provider_code: provider.code,
        model: provider.audio_model || provider.default_model,
        key_source: provider.key_source,
        status: 'failed',
        latency_ms: latencyMs,
        fallback_used: i > 0,
        error_message: err.message,
      })
    }
  }

  throw new AppError('UPSTREAM_ERROR', {
    message: 'Semua provider transkripsi audio gagal.',
    details: errors,
  })
}

const getStatus = async (app) => {
  const candidates = await resolveProviderCandidates({ app })
  return {
    app: app?.code || 'admin',
    active_providers: candidates.map((p) => ({
      code: p.code,
      model: p.default_model,
      supports_vision: p.supports_vision,
      supports_audio: p.supports_audio,
      supports_tools: p.supports_tools,
      key_source: p.key_source,
    })),
  }
}

module.exports = {
  chat,
  generateJson,
  transcribeAudio,
  getStatus,
}
