const crypto = require('crypto')
const config = require('../../config')
const db = require('../../database')
const { encrypt, generateAppKey } = require('../../utils/crypto')
const { AppError } = require('../../utils/errors')
const aiService = require('../ai/service')
const waService = require('../whatsapp/service')

const safeApp = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  description: row.description,
  api_key_prefix: row.api_key_prefix,
  webhook_url: row.webhook_url,
  has_webhook_secret: Boolean(row.webhook_secret_enc),
  allowed_providers: row.allowed_providers,
  rate_limit_rpm: row.rate_limit_rpm,
  is_active: row.is_active,
  created_at: row.created_at,
  updated_at: row.updated_at,
})

const safeProvider = (row) => {
  const hasEnvKey = Boolean(config.ai.envProviders[row.code]?.apiKey)
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    driver: row.driver,
    base_url: row.base_url,
    has_api_key: Boolean(row.api_key_enc),
    has_env_fallback: hasEnvKey,
    ready: Boolean(row.is_enabled && (row.api_key_enc || hasEnvKey)),
    default_model: row.default_model,
    vision_model: row.vision_model,
    audio_model: row.audio_model,
    priority: row.priority,
    is_enabled: row.is_enabled,
    supports_vision: row.supports_vision,
    supports_audio: row.supports_audio,
    supports_tools: row.supports_tools,
    updated_at: row.updated_at,
  }
}

const safeWaha = (row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  base_url: row.base_url,
  has_api_key: Boolean(row.api_key_enc),
  default_session: row.default_session,
  webhook_secret: row.webhook_secret,
  is_active: row.is_active,
  created_at: row.created_at,
  updated_at: row.updated_at,
})

// ==================== OVERVIEW ====================

const getOverview = async () => {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [apps, providers, instances, rules, aiStats, byApp, byProvider, waStats] = await Promise.all([
    db('ai_apps').orderBy('created_at', 'asc'),
    db('ai_providers').orderBy('priority', 'asc'),
    db('waha_instances').orderBy('created_at', 'asc'),
    db('wa_routing_rules').where({ is_active: true }).count('id as count').first(),
    db('ai_usage_logs')
      .where('created_at', '>=', since24h)
      .select(
        db.raw('count(*)::int as total'),
        db.raw("count(*) FILTER (WHERE status = 'success')::int as success"),
        db.raw("count(*) FILTER (WHERE status = 'failed')::int as failed"),
        db.raw('COALESCE(SUM(total_tokens), 0)::bigint as total_tokens'),
        db.raw('COALESCE(ROUND(AVG(latency_ms)), 0)::int as avg_latency_ms'),
      )
      .first(),
    db('ai_usage_logs')
      .where('created_at', '>=', since24h)
      .groupBy('app_code')
      .select('app_code', db.raw('count(*)::int as calls'), db.raw('COALESCE(SUM(total_tokens), 0)::bigint as tokens')),
    db('ai_usage_logs')
      .where('created_at', '>=', since24h)
      .groupBy('provider_code')
      .select('provider_code', db.raw('count(*)::int as calls'), db.raw('COALESCE(ROUND(AVG(latency_ms)), 0)::int as avg_ms')),
    db('wa_message_logs')
      .where('created_at', '>=', since24h)
      .select(
        db.raw("count(*) FILTER (WHERE direction = 'in')::int as inbound"),
        db.raw("count(*) FILTER (WHERE direction = 'out')::int as outbound"),
        db.raw("count(*) FILTER (WHERE status = 'failed')::int as failed"),
      )
      .first(),
  ])

  const providerList = providers.map(safeProvider)

  return {
    summary: {
      apps_count: apps.length,
      active_providers_count: providerList.filter((p) => p.ready).length,
      waha_instances_count: instances.filter((i) => i.is_active).length,
      routing_rules_count: Number(rules?.count || 0),
    },
    ai_24h: {
      total: Number(aiStats?.total || 0),
      success: Number(aiStats?.success || 0),
      failed: Number(aiStats?.failed || 0),
      total_tokens: Number(aiStats?.total_tokens || 0),
      avg_latency_ms: Number(aiStats?.avg_latency_ms || 0),
      by_app: byApp.map((r) => ({ app_code: r.app_code, calls: r.calls, tokens: Number(r.tokens || 0) })),
      by_provider: byProvider,
    },
    wa_24h: {
      inbound: Number(waStats?.inbound || 0),
      outbound: Number(waStats?.outbound || 0),
      failed: Number(waStats?.failed || 0),
    },
    apps: apps.map(safeApp),
    providers: providerList,
    waha_instances: instances.map(safeWaha),
  }
}

// ==================== APPS ====================

const listApps = async () => (await db('ai_apps').orderBy('created_at', 'asc')).map(safeApp)

const createApp = async (body) => {
  const code = String(body.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const name = String(body.name || '').trim()
  if (!code || !name) throw new AppError('VALIDATION_ERROR', { message: 'code dan name aplikasi wajib diisi.' })
  const dup = await db('ai_apps').where({ code }).first('id')
  if (dup) throw new AppError('CONFLICT', { message: `App code "${code}" sudah terdaftar.` })

  const key = generateAppKey(code)
  const [row] = await db('ai_apps')
    .insert({
      code,
      name,
      description: body.description ? String(body.description).trim() : null,
      api_key_hash: key.hash,
      api_key_prefix: key.prefix,
      webhook_url: body.webhook_url ? String(body.webhook_url).trim() : null,
      webhook_secret_enc: body.webhook_secret ? encrypt(body.webhook_secret) : null,
      allowed_providers: Array.isArray(body.allowed_providers) ? JSON.stringify(body.allowed_providers) : null,
      rate_limit_rpm: Number(body.rate_limit_rpm || 120),
      is_active: body.is_active !== false,
    })
    .returning('*')

  return { ...safeApp(row), api_key: key.raw }
}

const updateApp = async (id, body) => {
  const existing = await db('ai_apps').where({ id }).first()
  if (!existing) throw new AppError('NOT_FOUND', { message: 'Aplikasi tidak ditemukan.' })

  const patch = { updated_at: db.fn.now() }
  if (body.name !== undefined) patch.name = String(body.name).trim()
  if (body.description !== undefined) patch.description = body.description ? String(body.description).trim() : null
  if (body.webhook_url !== undefined) patch.webhook_url = body.webhook_url ? String(body.webhook_url).trim() : null
  if (body.webhook_secret !== undefined) {
    patch.webhook_secret_enc = body.webhook_secret ? encrypt(body.webhook_secret) : null
  }
  if (body.allowed_providers !== undefined) {
    patch.allowed_providers = Array.isArray(body.allowed_providers) && body.allowed_providers.length
      ? JSON.stringify(body.allowed_providers)
      : null
  }
  if (body.rate_limit_rpm !== undefined) patch.rate_limit_rpm = Number(body.rate_limit_rpm)
  if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active)

  const [updated] = await db('ai_apps').where({ id }).update(patch).returning('*')
  return safeApp(updated)
}

const rotateAppKey = async (id) => {
  const existing = await db('ai_apps').where({ id }).first()
  if (!existing) throw new AppError('NOT_FOUND', { message: 'Aplikasi tidak ditemukan.' })
  const key = generateAppKey(existing.code)
  const [updated] = await db('ai_apps')
    .where({ id })
    .update({ api_key_hash: key.hash, api_key_prefix: key.prefix, updated_at: db.fn.now() })
    .returning('*')
  return { ...safeApp(updated), api_key: key.raw }
}

const deleteApp = async (id) => {
  const count = await db('ai_apps').where({ id }).delete()
  if (!count) throw new AppError('NOT_FOUND', { message: 'Aplikasi tidak ditemukan.' })
  return { id, deleted: true }
}

// ==================== PROVIDERS ====================

const listProviders = async () => (await db('ai_providers').orderBy('priority', 'asc')).map(safeProvider)

const upsertProvider = async (body) => {
  const code = String(body.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  if (!code) throw new AppError('VALIDATION_ERROR', { message: 'code provider wajib diisi.' })
  const existing = await db('ai_providers').where({ code }).first()

  if (existing) {
    const patch = { updated_at: db.fn.now() }
    if (body.name !== undefined) patch.name = String(body.name).trim()
    if (body.driver !== undefined) patch.driver = body.driver
    if (body.base_url !== undefined) patch.base_url = body.base_url ? String(body.base_url).trim() : null
    if (body.api_key !== undefined && String(body.api_key).trim()) {
      patch.api_key_enc = encrypt(String(body.api_key).trim())
    }
    if (body.clear_api_key) patch.api_key_enc = null
    if (body.default_model !== undefined) patch.default_model = String(body.default_model).trim()
    if (body.vision_model !== undefined) patch.vision_model = body.vision_model ? String(body.vision_model).trim() : null
    if (body.audio_model !== undefined) patch.audio_model = body.audio_model ? String(body.audio_model).trim() : null
    if (body.priority !== undefined) patch.priority = Number(body.priority)
    if (body.is_enabled !== undefined) patch.is_enabled = Boolean(body.is_enabled)
    if (body.supports_vision !== undefined) patch.supports_vision = Boolean(body.supports_vision)
    if (body.supports_audio !== undefined) patch.supports_audio = Boolean(body.supports_audio)
    if (body.supports_tools !== undefined) patch.supports_tools = Boolean(body.supports_tools)

    const [updated] = await db('ai_providers').where({ id: existing.id }).update(patch).returning('*')
    return safeProvider(updated)
  }

  const [inserted] = await db('ai_providers')
    .insert({
      code,
      name: String(body.name || code).trim(),
      driver: body.driver || (code === 'gemini' ? 'gemini' : 'openai_compat'),
      base_url: body.base_url ? String(body.base_url).trim() : null,
      api_key_enc: body.api_key ? encrypt(String(body.api_key).trim()) : null,
      default_model: String(body.default_model || 'gpt-4o-mini').trim(),
      vision_model: body.vision_model ? String(body.vision_model).trim() : null,
      audio_model: body.audio_model ? String(body.audio_model).trim() : null,
      priority: Number(body.priority ?? 10),
      is_enabled: body.is_enabled !== false,
      supports_vision: Boolean(body.supports_vision),
      supports_audio: Boolean(body.supports_audio),
      supports_tools: body.supports_tools !== false,
    })
    .returning('*')
  return safeProvider(inserted)
}

const testProvider = async (code) => aiService.chat({
  app: { id: null, code: 'hub-test' },
  messages: [{ role: 'user', content: 'Balas singkat: OK' }],
  preferredProvider: code,
  temperature: 0,
  maxTokens: 20,
})

// ==================== WAHA INSTANCES & ROUTING RULES ====================

const listWahaInstances = async () => {
  const rows = await db('waha_instances').orderBy('created_at', 'asc')
  return rows.map(safeWaha)
}

const createWahaInstance = async (body) => {
  const code = String(body.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const name = String(body.name || '').trim()
  const baseUrl = String(body.base_url || '').trim().replace(/\/+$/, '')
  if (!code || !name || !baseUrl) {
    throw new AppError('VALIDATION_ERROR', { message: 'code, name, dan base_url WAHA wajib diisi.' })
  }
  const dup = await db('waha_instances').where({ code }).first('id')
  if (dup) throw new AppError('CONFLICT', { message: `WAHA instance "${code}" sudah ada.` })

  const secret = body.webhook_secret
    ? String(body.webhook_secret).trim()
    : crypto.randomBytes(20).toString('hex')

  const [row] = await db('waha_instances')
    .insert({
      code,
      name,
      base_url: baseUrl,
      api_key_enc: body.api_key ? encrypt(String(body.api_key).trim()) : null,
      default_session: String(body.default_session || 'default').trim(),
      webhook_secret: secret,
      is_active: body.is_active !== false,
    })
    .returning('*')
  return safeWaha(row)
}

const updateWahaInstance = async (id, body) => {
  const existing = await db('waha_instances').where({ id }).first()
  if (!existing) throw new AppError('NOT_FOUND', { message: 'WAHA instance tidak ditemukan.' })

  const patch = { updated_at: db.fn.now() }
  if (body.name !== undefined) patch.name = String(body.name).trim()
  if (body.base_url !== undefined) patch.base_url = String(body.base_url).trim().replace(/\/+$/, '')
  if (body.api_key !== undefined && String(body.api_key).trim()) {
    patch.api_key_enc = encrypt(String(body.api_key).trim())
  }
  if (body.default_session !== undefined) patch.default_session = String(body.default_session || 'default').trim()
  if (body.webhook_secret !== undefined) patch.webhook_secret = String(body.webhook_secret || '').trim() || null
  if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active)

  const [updated] = await db('waha_instances').where({ id }).update(patch).returning('*')
  return safeWaha(updated)
}

const deleteWahaInstance = async (id) => {
  const count = await db('waha_instances').where({ id }).delete()
  if (!count) throw new AppError('NOT_FOUND', { message: 'WAHA instance tidak ditemukan.' })
  return { id, deleted: true }
}

const listRoutingRules = async () => db('wa_routing_rules as r')
  .join('waha_instances as w', 'w.id', 'r.waha_instance_id')
  .join('ai_apps as a', 'a.id', 'r.app_id')
  .select(
    'r.*',
    'w.code as waha_instance_code',
    'w.name as waha_instance_name',
    'a.code as app_code',
    'a.name as app_name',
  )
  .orderBy('r.priority', 'asc')

const createRoutingRule = async (body) => {
  if (!body.waha_instance_id || !body.app_id || !body.name) {
    throw new AppError('VALIDATION_ERROR', { message: 'name, waha_instance_id, dan app_id wajib diisi.' })
  }
  const [row] = await db('wa_routing_rules')
    .insert({
      name: String(body.name).trim(),
      waha_instance_id: body.waha_instance_id,
      app_id: body.app_id,
      match_type: ['all', 'group', 'phone', 'prefix'].includes(body.match_type) ? body.match_type : 'all',
      match_value: body.match_value ? String(body.match_value).trim() : null,
      strip_prefix: body.strip_prefix !== false,
      auto_transcribe_vn: Boolean(body.auto_transcribe_vn),
      priority: Number(body.priority ?? 10),
      is_active: body.is_active !== false,
    })
    .returning('*')
  return row
}

const updateRoutingRule = async (id, body) => {
  const existing = await db('wa_routing_rules').where({ id }).first()
  if (!existing) throw new AppError('NOT_FOUND', { message: 'Routing rule tidak ditemukan.' })
  const patch = { updated_at: db.fn.now() }
  if (body.name !== undefined) patch.name = String(body.name).trim()
  if (body.match_type !== undefined) patch.match_type = body.match_type
  if (body.match_value !== undefined) patch.match_value = body.match_value ? String(body.match_value).trim() : null
  if (body.strip_prefix !== undefined) patch.strip_prefix = Boolean(body.strip_prefix)
  if (body.auto_transcribe_vn !== undefined) patch.auto_transcribe_vn = Boolean(body.auto_transcribe_vn)
  if (body.priority !== undefined) patch.priority = Number(body.priority)
  if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active)
  const [updated] = await db('wa_routing_rules').where({ id }).update(patch).returning('*')
  return updated
}

const deleteRoutingRule = async (id) => {
  const count = await db('wa_routing_rules').where({ id }).delete()
  if (!count) throw new AppError('NOT_FOUND', { message: 'Routing rule tidak ditemukan.' })
  return { id, deleted: true }
}

const listAiLogs = async ({ app_code, limit = 50 } = {}) => {
  const q = db('ai_usage_logs').orderBy('created_at', 'desc').limit(Math.min(100, Number(limit) || 50))
  if (app_code) q.where({ app_code })
  return q
}

const listWaLogs = async ({ instance_code, app_code, limit = 50 } = {}) => {
  const q = db('wa_message_logs').orderBy('created_at', 'desc').limit(Math.min(100, Number(limit) || 50))
  if (instance_code) q.where({ waha_instance_code: instance_code })
  if (app_code) q.where({ app_code })
  return q
}

const testWahaSend = async ({ instanceCode, chatId, text }) => waService.sendMessage({
  app: { id: null, code: 'hub-admin' },
  instanceCode,
  chatId,
  text: text || '✅ Tes kirim WhatsApp dari *api-ai-hub* berhasil!',
})

module.exports = {
  getOverview,
  listApps,
  createApp,
  updateApp,
  rotateAppKey,
  deleteApp,
  listProviders,
  upsertProvider,
  testProvider,
  listWahaInstances,
  createWahaInstance,
  updateWahaInstance,
  deleteWahaInstance,
  checkWahaHealth: waService.checkInstanceHealth,
  testWahaSend,
  listRoutingRules,
  createRoutingRule,
  updateRoutingRule,
  deleteRoutingRule,
  listAiLogs,
  listWaLogs,
}
