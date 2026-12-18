const config = require('../../config')
const db = require('../../database')
const { decrypt, safeEqual } = require('../../utils/crypto')
const logger = require('../../utils/logger')
const { AppError } = require('../../utils/errors')
const aiService = require('../ai/service')
const wahaClient = require('./waha.client')

const BOT_MARKER = '\u200B'
const CACHE_TTL_MS = 120 * 1000
const recentBotMessageIds = new Map()
const recentIncomingIds = new Map()

const cleanupMap = (map) => {
  const now = Date.now()
  map.forEach((exp, k) => {
    if (exp <= now) map.delete(k)
  })
}

const getIdVariants = (raw) => {
  const s = String(raw || '').trim()
  if (!s) return []
  const set = new Set([s])
  const parts = s.split('_')
  if (parts.length >= 3) set.add(parts[parts.length - 1])
  return [...set]
}

const rememberBotId = (msgId) => {
  cleanupMap(recentBotMessageIds)
  const exp = Date.now() + CACHE_TTL_MS
  getIdVariants(msgId).forEach((v) => recentBotMessageIds.set(v, exp))
}

const isBotEcho = (text, msgId) => {
  cleanupMap(recentBotMessageIds)
  if (String(text || '').includes(BOT_MARKER)) return true
  return getIdVariants(msgId).some((v) => recentBotMessageIds.has(v))
}

const markIncomingIfNew = (msgId) => {
  cleanupMap(recentIncomingIds)
  const variants = getIdVariants(msgId)
  if (!variants.length) return true
  if (variants.some((v) => recentIncomingIds.has(v))) return false
  const exp = Date.now() + CACHE_TTL_MS
  variants.forEach((v) => recentIncomingIds.set(v, exp))
  return true
}

const extractPhoneFromJid = (jid) => {
  const s = String(jid || '').trim()
  if (!s || s.endsWith('@lid') || s.endsWith('@g.us')) return ''
  const left = s.split('@')[0].split(':')[0]
  return left.replace(/\D/g, '')
}

const resolveSenderPhone = (payload) => {
  const candidates = [
    payload?._data?.key?.participantAlt,
    payload?._data?.key?.remoteJidAlt,
    payload?._data?.Info?.SenderAlt,
    payload?.participant,
    payload?._data?.key?.participant,
    payload?.from,
    payload?._data?.key?.remoteJid,
  ]
  for (const c of candidates) {
    const phone = extractPhoneFromJid(c)
    if (phone && phone.length >= 8 && phone.length <= 16) return phone
  }
  return ''
}

const resolveChatId = (payload) => {
  const candidates = [payload?.from, payload?.to, payload?.chatId, payload?._data?.key?.remoteJid]
  const groupJid = candidates.find((v) => typeof v === 'string' && v.endsWith('@g.us'))
  if (groupJid) return groupJid
  if (payload?.fromMe) return payload?.to || payload?.from || ''
  return payload?.from || payload?.to || ''
}

const resolveWahaInstance = async (instanceCode = null) => {
  let row = null
  if (instanceCode) {
    row = await db('waha_instances').where({ code: instanceCode, is_active: true }).first()
  } else {
    row = await db('waha_instances').where({ is_active: true }).orderBy('created_at', 'asc').first()
  }

  if (row) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      base_url: row.base_url,
      api_key: decrypt(row.api_key_enc) || config.waha.apiKey,
      default_session: row.default_session || 'default',
      webhook_secret: row.webhook_secret || '',
    }
  }

  if (config.waha.baseUrl) {
    return {
      id: null,
      code: instanceCode || 'env-default',
      name: 'Env WAHA',
      base_url: config.waha.baseUrl,
      api_key: config.waha.apiKey,
      default_session: config.waha.session || 'default',
      webhook_secret: '',
    }
  }

  throw new AppError('SERVICE_UNAVAILABLE', {
    message: 'Belum ada WAHA instance yang terkonfigurasi di AI Hub.',
  })
}

const logWaMessage = async (entry) => {
  try {
    await db('wa_message_logs').insert({
      waha_instance_code: entry.instanceCode || 'default',
      app_code: entry.appCode || null,
      direction: entry.direction || 'out',
      chat_id: String(entry.chatId || '-').slice(0, 160),
      sender_phone: entry.senderPhone ? String(entry.senderPhone).slice(0, 64) : null,
      external_message_id: entry.externalMessageId ? String(entry.externalMessageId).slice(0, 160) : null,
      has_media: Boolean(entry.hasMedia),
      media_type: entry.mediaType ? String(entry.mediaType).slice(0, 40) : null,
      body_preview: entry.bodyPreview ? String(entry.bodyPreview).slice(0, 400) : null,
      status: entry.status || 'sent',
      error_message: entry.errorMessage ? String(entry.errorMessage).slice(0, 600) : null,
    })
  } catch (err) {
    logger.warn(`Gagal menulis wa_message_logs: ${err.message}`)
  }
}

const sendMessage = async ({
  app,
  instanceCode = null,
  chatId,
  text,
  replyTo = null,
  session = null,
  markAsBot = true,
}) => {
  const inst = await resolveWahaInstance(instanceCode)
  const finalText = markAsBot ? `${text}${BOT_MARKER}` : String(text || '')
  try {
    const res = await wahaClient.sendText({
      baseUrl: inst.base_url,
      apiKey: inst.api_key,
      session: session || inst.default_session,
      chatId,
      text: finalText,
      replyTo,
    })
    if (res.message_id) rememberBotId(res.message_id)
    await logWaMessage({
      instanceCode: inst.code,
      appCode: app?.code || 'system',
      direction: 'out',
      chatId: res.chat_id,
      externalMessageId: res.message_id,
      bodyPreview: text,
      status: 'sent',
    })
    return {
      sent: true,
      instance_code: inst.code,
      chat_id: res.chat_id,
      message_id: res.message_id,
    }
  } catch (err) {
    await logWaMessage({
      instanceCode: inst.code,
      appCode: app?.code || 'system',
      direction: 'out',
      chatId,
      bodyPreview: text,
      status: 'failed',
      errorMessage: err.message,
    })
    throw new AppError('UPSTREAM_ERROR', { message: err.message })
  }
}

const checkInstanceHealth = async (instanceCode = null) => {
  const inst = await resolveWahaInstance(instanceCode)
  const info = await wahaClient.getSessions({ baseUrl: inst.base_url, apiKey: inst.api_key })
  return {
    instance_code: inst.code,
    name: inst.name,
    base_url: inst.base_url,
    ...info,
  }
}

const matchRule = (rule, { chatId, senderPhone, text }) => {
  const type = rule.match_type
  const val = String(rule.match_value || '').trim()
  if (type === 'all') return true
  if (type === 'group') return Boolean(val && chatId === val)
  if (type === 'phone') {
    const cleanVal = val.replace(/\D/g, '')
    return Boolean(cleanVal && senderPhone && senderPhone === cleanVal)
  }
  if (type === 'prefix') {
    if (!val) return false
    return String(text || '').trim().toLowerCase().startsWith(val.toLowerCase())
  }
  return false
}

const handleWebhook = async ({
  instanceCode, secret = '', event = '', payload = {},
}) => {
  if (!['message', 'message.any'].includes(event)) {
    return { ignored: true, reason: `event_${event}` }
  }

  const inst = await db('waha_instances').where({ code: instanceCode, is_active: true }).first()
  if (!inst) {
    throw new AppError('NOT_FOUND', { message: `WAHA instance "${instanceCode}" tidak ditemukan.` })
  }

  if (inst.webhook_secret && !safeEqual(secret, inst.webhook_secret)) {
    throw new AppError('UNAUTHORIZED', { message: 'Webhook secret tidak valid.' })
  }

  const rawText = String(payload.body || payload.caption || '').trim()
  const externalId = wahaClient.extractMessageId(payload)
  if (isBotEcho(rawText, externalId)) {
    return { ignored: true, reason: 'bot_echo' }
  }
  if (!markIncomingIfNew(externalId)) {
    return { ignored: true, reason: 'duplicate' }
  }

  const chatId = resolveChatId(payload)
  const senderPhone = resolveSenderPhone(payload)
  const isGroup = String(chatId).endsWith('@g.us')

  // Load routing rules untuk instance ini, urutkan by priority
  const rules = await db('wa_routing_rules as r')
    .join('ai_apps as a', 'a.id', 'r.app_id')
    .where({ 'r.waha_instance_id': inst.id, 'r.is_active': true, 'a.is_active': true })
    .whereNotNull('a.webhook_url')
    .select(
      'r.*',
      'a.code as app_code',
      'a.name as app_name',
      'a.webhook_url as app_webhook_url',
      'a.webhook_secret_enc as app_webhook_secret_enc',
    )
    .orderBy('r.priority', 'asc')

  const matched = rules.find((r) => matchRule(r, { chatId, senderPhone, text: rawText }))
  if (!matched) {
    await logWaMessage({
      instanceCode: inst.code,
      direction: 'in',
      chatId,
      senderPhone,
      externalMessageId: externalId,
      hasMedia: Boolean(payload.hasMedia),
      bodyPreview: rawText,
      status: 'ignored',
      errorMessage: 'no_matching_routing_rule',
    })
    return { ignored: true, reason: 'no_matching_rule' }
  }

  let forwardedText = rawText
  if (matched.match_type === 'prefix' && matched.strip_prefix && matched.match_value) {
    forwardedText = rawText.slice(matched.match_value.length).trim()
  }

  // Unduh media (gambar / Voice Note) bila ada
  const rawMedia = payload.media || (payload.mediaUrl ? { url: payload.mediaUrl, mimetype: payload.mimetype } : null)
  const apiKey = decrypt(inst.api_key_enc) || config.waha.apiKey
  let media = null
  let voiceTranscript = null
  if (payload.hasMedia && rawMedia) {
    media = await wahaClient.downloadMedia({ baseUrl: inst.base_url, apiKey, media: rawMedia })
    if (media && matched.auto_transcribe_vn && /^audio\//i.test(String(media.mimeType || ''))) {
      try {
        const tr = await aiService.transcribeAudio({
          app: { id: matched.app_id, code: matched.app_code },
          base64: media.base64,
          mimeType: media.mimeType,
        })
        voiceTranscript = tr.text
        forwardedText = [forwardedText, tr.text].filter(Boolean).join('\n').trim()
      } catch (err) {
        logger.warn(`WAHA Hub auto-transcribe VN gagal: ${err.message}`)
      }
    }
  }

  // Forward ke webhook_url app tujuan
  const appSecret = decrypt(matched.app_webhook_secret_enc)
  const forwardHeaders = {
    'Content-Type': 'application/json',
    'X-Hub-Instance': inst.code,
    'X-Hub-App-Code': matched.app_code,
  }
  if (appSecret) forwardHeaders['X-Hub-Webhook-Secret'] = appSecret

  try {
    const res = await fetch(matched.app_webhook_url, {
      method: 'POST',
      headers: forwardHeaders,
      body: JSON.stringify({
        source: 'api-ai-hub',
        instance_code: inst.code,
        rule_id: matched.id,
        event,
        message: {
          id: externalId,
          chat_id: chatId,
          sender_phone: senderPhone,
          is_group: isGroup,
          from_me: Boolean(payload.fromMe),
          text: forwardedText,
          raw_text: rawText,
          voice_transcript: voiceTranscript,
          media,
        },
        raw_payload: payload,
      }),
      signal: AbortSignal.timeout(25000),
    })

    await logWaMessage({
      instanceCode: inst.code,
      appCode: matched.app_code,
      direction: 'in',
      chatId,
      senderPhone,
      externalMessageId: externalId,
      hasMedia: Boolean(media),
      mediaType: media?.mimeType || null,
      bodyPreview: forwardedText || (media ? `[${media.mimeType}]` : ''),
      status: res.ok ? 'routed' : 'failed',
      errorMessage: res.ok ? null : `Forward HTTP ${res.status}`,
    })

    return {
      routed: res.ok,
      app_code: matched.app_code,
      http_status: res.status,
    }
  } catch (err) {
    await logWaMessage({
      instanceCode: inst.code,
      appCode: matched.app_code,
      direction: 'in',
      chatId,
      senderPhone,
      externalMessageId: externalId,
      hasMedia: Boolean(media),
      bodyPreview: forwardedText,
      status: 'failed',
      errorMessage: err.message,
    })
    throw new AppError('UPSTREAM_ERROR', { message: `Forward ke ${matched.app_code} gagal: ${err.message}` })
  }
}

module.exports = {
  sendMessage,
  checkInstanceHealth,
  handleWebhook,
}
