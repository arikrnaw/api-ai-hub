/**
 * Multi-Provider LLM Engine:
 * - driver `gemini`        : Google Gemini API (native chat, vision, audio, structured JSON, tool calling)
 * - driver `openai_compat` : OpenAI, Groq, DeepSeek, Ollama/Custom OpenAI-compatible APIs
 */
const config = require('../../config')

const fetchWithTimeout = (url, options = {}, timeoutMs = config.ai.timeoutMs) => fetch(url, {
  ...options,
  signal: AbortSignal.timeout(timeoutMs),
})

const cleanJsonText = (raw) => {
  const s = String(raw || '').trim()
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i)
  return (fenced ? fenced[1] : s).trim()
}

const normalizeAudioMime = (rawMime) => {
  const clean = String(rawMime || 'audio/ogg').split(';')[0].trim().toLowerCase()
  if (clean === 'audio/opus') return 'audio/ogg'
  if (clean.startsWith('audio/')) return clean
  return 'audio/ogg'
}

// ==================== GEMINI DRIVER ====================

const toGeminiContents = (messages = [], mediaList = []) => {
  const contents = []
  messages.forEach((m) => {
    if (!m) return
    if (m.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [{
          functionResponse: {
            name: m.name || 'tool',
            response: { result: m.content },
          },
        }],
      })
      return
    }
    if (m.role === 'assistant') {
      const parts = []
      if (m.content) parts.push({ text: String(m.content) })
      if (Array.isArray(m.tool_calls)) {
        m.tool_calls.forEach((tc) => {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.arguments || {},
            },
          })
        })
      }
      if (parts.length) contents.push({ role: 'model', parts })
      return
    }
    // user message
    const parts = [{ text: String(m.content || '') }]
    if (Array.isArray(m.media) && m.media.length) {
      m.media.slice(0, 5).forEach((img) => {
        if (img?.base64) {
          parts.push({
            inline_data: { mime_type: img.mimeType || 'image/jpeg', data: img.base64 },
          })
        }
      })
    }
    contents.push({ role: 'user', parts })
  })

  // Lampirkan mediaList tambahan pada pesan user terakhir
  if (Array.isArray(mediaList) && mediaList.length) {
    const mediaParts = mediaList
      .slice(0, 5)
      .filter((img) => img?.base64)
      .map((img) => ({
        inline_data: { mime_type: img.mimeType || 'image/jpeg', data: img.base64 },
      }))
    if (mediaParts.length) {
      const last = contents[contents.length - 1]
      if (last && last.role === 'user') last.parts.push(...mediaParts)
      else contents.push({ role: 'user', parts: [{ text: '(Lampiran media)' }, ...mediaParts] })
    }
  }

  return contents
}

const callGeminiChat = async ({
  provider,
  systemPrompt,
  messages,
  mediaList = [],
  tools = [],
  responseFormat = 'text',
  temperature = 0.4,
  maxTokens,
}) => {
  const baseUrl = String(provider.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')
  const model = (mediaList.length && provider.vision_model) ? provider.vision_model : provider.default_model
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.api_key)}`

  const generationConfig = { temperature }
  if (maxTokens) generationConfig.maxOutputTokens = Number(maxTokens)
  if (responseFormat === 'json') generationConfig.responseMimeType = 'application/json'

  const body = {
    ...(systemPrompt ? { system_instruction: { parts: [{ text: systemPrompt }] } } : {}),
    contents: toGeminiContents(messages, mediaList),
    generationConfig,
    ...(Array.isArray(tools) && tools.length
      ? { tools: [{ function_declarations: tools }] }
      : {}),
  }

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 300)}`)
  }

  const json = await res.json()
  const parts = json?.candidates?.[0]?.content?.parts || []
  const text = parts.filter((p) => typeof p.text === 'string').map((p) => p.text).join('').trim()
  const toolCalls = parts
    .filter((p) => p.functionCall)
    .map((p, idx) => ({
      id: `gem_${Date.now()}_${idx}`,
      name: p.functionCall.name,
      arguments: p.functionCall.args || {},
    }))

  const usageMeta = json?.usageMetadata || {}
  return {
    provider: provider.code,
    model,
    text,
    tool_calls: toolCalls,
    usage: {
      prompt_tokens: usageMeta.promptTokenCount ?? null,
      completion_tokens: usageMeta.candidatesTokenCount ?? null,
      total_tokens: usageMeta.totalTokenCount ?? null,
    },
  }
}

const callGeminiTranscribe = async ({
  provider, base64, mimeType, language = 'id',
}) => {
  const baseUrl = String(provider.base_url || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')
  const model = provider.audio_model || provider.default_model
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.api_key)}`

  const prompt = language === 'en'
    ? 'Transcribe this audio accurately into clean text. Return ONLY the transcript without extra commentary.'
    : 'Transkripsikan rekaman suara Bahasa Indonesia/Inggris ini menjadi teks yang akurat dan natural. Pertahankan nominal uang dengan jelas. Kembalikan HANYA teks transkripsinya tanpa tanda kutip atau komentar.'

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inline_data: { mime_type: normalizeAudioMime(mimeType), data: base64 } },
        ],
      }],
      generationConfig: { temperature: 0.1 },
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Gemini Audio HTTP ${res.status}: ${errText.slice(0, 260)}`)
  }

  const json = await res.json()
  const text = (json?.candidates?.[0]?.content?.parts || [])
    .filter((p) => typeof p.text === 'string')
    .map((p) => p.text)
    .join(' ')
    .trim()
  if (!text) throw new Error('Gemini tidak mengembalikan teks transkripsi.')
  const usageMeta = json?.usageMetadata || {}
  return {
    provider: provider.code,
    model,
    text,
    usage: {
      prompt_tokens: usageMeta.promptTokenCount ?? null,
      completion_tokens: usageMeta.candidatesTokenCount ?? null,
      total_tokens: usageMeta.totalTokenCount ?? null,
    },
  }
}

// ==================== OPENAI-COMPATIBLE DRIVER (OpenAI, Groq, DeepSeek, Custom) ====================

const toOpenAIMessages = (systemPrompt, messages = [], mediaList = []) => {
  const out = []
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt })

  messages.forEach((m) => {
    if (!m) return
    if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.tool_call_id || `call_${m.name || 'tool'}`,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? {}),
      })
      return
    }
    if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.content ? String(m.content) : null }
      if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
        msg.tool_calls = m.tool_calls.map((tc, idx) => ({
          id: tc.id || `call_${idx}`,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}),
          },
        }))
      }
      out.push(msg)
      return
    }
    // user
    if (Array.isArray(m.media) && m.media.length) {
      out.push({
        role: 'user',
        content: [
          { type: 'text', text: String(m.content || '') },
          ...m.media.slice(0, 5).filter((img) => img?.base64).map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}` },
          })),
        ],
      })
    } else {
      out.push({ role: 'user', content: String(m.content || '') })
    }
  })

  if (Array.isArray(mediaList) && mediaList.length) {
    const imgParts = mediaList.slice(0, 5).filter((img) => img?.base64).map((img) => ({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType || 'image/jpeg'};base64,${img.base64}` },
    }))
    if (imgParts.length) {
      const last = out[out.length - 1]
      if (last && last.role === 'user') {
        if (Array.isArray(last.content)) last.content.push(...imgParts)
        else last.content = [{ type: 'text', text: String(last.content || '') }, ...imgParts]
      } else {
        out.push({ role: 'user', content: [{ type: 'text', text: '(Lampiran media)' }, ...imgParts] })
      }
    }
  }

  return out
}

const callOpenAICompatChat = async ({
  provider,
  systemPrompt,
  messages,
  mediaList = [],
  tools = [],
  responseFormat = 'text',
  temperature = 0.4,
  maxTokens,
}) => {
  const baseUrl = String(provider.base_url || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = (mediaList.length && provider.vision_model) ? provider.vision_model : provider.default_model
  const oaiTools = Array.isArray(tools) && tools.length
    ? tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }))
    : []

  const body = {
    model,
    temperature,
    messages: toOpenAIMessages(systemPrompt, messages, mediaList),
    ...(maxTokens ? { max_tokens: Number(maxTokens) } : {}),
    ...(responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
    ...(oaiTools.length ? { tools: oaiTools, tool_choice: 'auto' } : {}),
  }

  const res = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.api_key}`,
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`${provider.code} HTTP ${res.status}: ${errText.slice(0, 300)}`)
  }

  const json = await res.json()
  const msg = json?.choices?.[0]?.message || {}
  const toolCalls = (msg.tool_calls || []).map((tc) => {
    let parsedArgs = {}
    try {
      parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {}
    } catch {
      parsedArgs = {}
    }
    return {
      id: tc.id,
      name: tc.function?.name,
      arguments: parsedArgs,
    }
  })

  return {
    provider: provider.code,
    model,
    text: String(msg.content || '').trim(),
    tool_calls: toolCalls,
    usage: {
      prompt_tokens: json?.usage?.prompt_tokens ?? null,
      completion_tokens: json?.usage?.completion_tokens ?? null,
      total_tokens: json?.usage?.total_tokens ?? null,
    },
  }
}

const callOpenAICompatTranscribe = async ({
  provider, base64, mimeType, language = 'id',
}) => {
  const baseUrl = String(provider.base_url || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = provider.audio_model || 'whisper-1'
  const cleanMime = normalizeAudioMime(mimeType)
  const extMap = {
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
  }
  const ext = extMap[cleanMime] || 'ogg'
  const buf = Buffer.from(base64, 'base64')
  const form = new FormData()
  form.append('file', new Blob([buf], { type: cleanMime }), `voice.${ext}`)
  form.append('model', model)
  if (language) form.append('language', language)

  const res = await fetchWithTimeout(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${provider.api_key}` },
    body: form,
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`${provider.code} Whisper HTTP ${res.status}: ${errText.slice(0, 260)}`)
  }

  const json = await res.json()
  const text = String(json?.text || '').trim()
  if (!text) throw new Error(`${provider.code} tidak mengembalikan teks transkripsi.`)
  return {
    provider: provider.code,
    model,
    text,
    usage: { prompt_tokens: null, completion_tokens: null, total_tokens: null },
  }
}

const invokeChat = (params) => (params.provider.driver === 'gemini'
  ? callGeminiChat(params)
  : callOpenAICompatChat(params))

const invokeTranscribe = (params) => (params.provider.driver === 'gemini'
  ? callGeminiTranscribe(params)
  : callOpenAICompatTranscribe(params))

module.exports = {
  invokeChat,
  invokeTranscribe,
  cleanJsonText,
}
