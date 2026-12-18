const logger = require('../../utils/logger')

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms) })

const normalizeChatId = (raw) => {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (s.includes('@')) return s
  let digits = s.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  return `${digits}@c.us`
}

const extractMessageId = (data) => {
  if (!data) return null
  if (typeof data.id === 'string' && data.id.trim()) return data.id.trim()
  if (typeof data.id?._serialized === 'string' && data.id._serialized.trim()) return data.id._serialized.trim()
  if (typeof data.id?.id === 'string' && data.id.id.trim()) return data.id.id.trim()
  if (typeof data.key?.id === 'string' && data.key.id.trim()) return data.key.id.trim()
  if (typeof data._data?.Info?.ID === 'string' && data._data.Info.ID.trim()) return data._data.Info.ID.trim()
  return null
}

const sendText = async ({
  baseUrl, apiKey, session = 'default', chatId, text, replyTo = null,
}) => {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  const targetChatId = normalizeChatId(chatId)
  if (!cleanBase) throw new Error('WAHA base_url belum diisi.')
  if (!targetChatId) throw new Error('chat_id tujuan wajib diisi.')

  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) headers['X-Api-Key'] = String(apiKey).trim()

  const payload = {
    session: String(session || 'default').trim() || 'default',
    chatId: targetChatId,
    text: String(text || ''),
    ...(replyTo ? { reply_to: replyTo } : {}),
  }

  const res = await fetch(`${cleanBase}/api/sendText`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`WAHA sendText gagal (${res.status}): ${errText.slice(0, 260) || res.statusText}`)
  }

  const data = await res.json().catch(() => null)
  return {
    message_id: extractMessageId(data),
    chat_id: targetChatId,
    raw: data,
  }
}

const getSessions = async ({ baseUrl, apiKey }) => {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!cleanBase) return { status: 'disabled', sessions: [] }
  const started = Date.now()
  try {
    const res = await fetch(`${cleanBase}/api/sessions`, {
      headers: apiKey ? { 'X-Api-Key': String(apiKey).trim() } : {},
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) {
      return {
        status: 'degraded',
        http_status: res.status,
        latency_ms: Date.now() - started,
        sessions: [],
      }
    }
    const list = await res.json().catch(() => [])
    const sessions = Array.isArray(list) ? list : []
    const working = sessions.some((s) => s.status === 'WORKING')
    return {
      status: working ? 'up' : 'degraded',
      latency_ms: Date.now() - started,
      sessions: sessions.map((s) => ({
        name: s.name,
        status: s.status,
        me_id: s.me?.id || null,
        me_name: s.me?.pushName || null,
      })),
    }
  } catch (err) {
    return {
      status: 'down',
      latency_ms: Date.now() - started,
      error: err.message,
      sessions: [],
    }
  }
}

const downloadMedia = async ({ baseUrl, apiKey, media }) => {
  if (!media) return null
  if (media.data && typeof media.data === 'string') {
    return {
      base64: media.data.replace(/^data:[^;]+;base64,/, ''),
      mimeType: media.mimetype || media.mimeType || 'image/jpeg',
    }
  }
  if (!media.url) return null

  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  let targetUrl = media.url
  if (cleanBase && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(targetUrl)) {
    const u = new URL(targetUrl)
    targetUrl = `${cleanBase}${u.pathname}${u.search}`
  }

  const delays = [0, 700, 1400]
  for (let i = 0; i < delays.length; i += 1) {
    if (delays[i] > 0) await sleep(delays[i])
    try {
      const res = await fetch(targetUrl, {
        headers: apiKey ? { 'X-Api-Key': String(apiKey).trim() } : {},
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const buf = await res.arrayBuffer()
        if (buf.byteLength > 0 && buf.byteLength <= 8 * 1024 * 1024) {
          return {
            base64: Buffer.from(buf).toString('base64'),
            mimeType: media.mimetype || media.mimeType || res.headers.get('content-type') || 'image/jpeg',
          }
        }
      }
    } catch (err) {
      logger.warn(`WAHA Hub media download attempt ${i + 1} failed: ${err.message}`)
    }
  }
  return null
}

module.exports = {
  normalizeChatId,
  extractMessageId,
  sendText,
  getSessions,
  downloadMedia,
}
