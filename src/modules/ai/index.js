const router = require('express').Router()
const { requireAppKey } = require('../../middlewares/auth')
const { ok, wrapAll } = require('../../utils/response')
const { AppError } = require('../../utils/errors')
const service = require('./service')

router.use(requireAppKey)

const resolveMessages = (b) => {
  if (Array.isArray(b.messages) && b.messages.length) return b.messages
  if (b.prompt || b.text) return [{ role: 'user', content: String(b.prompt || b.text) }]
  return []
}

const ctrl = wrapAll({
  status: async (req, res) => ok(res, await service.getStatus(req.appClient)),

  chat: async (req, res) => {
    const b = req.body || {}
    const messages = resolveMessages(b)
    if (!messages.length && !(Array.isArray(b.media_list) && b.media_list.length)) {
      throw new AppError('VALIDATION_ERROR', { message: 'messages atau prompt/text wajib diisi.' })
    }
    const result = await service.chat({
      app: req.appClient,
      systemPrompt: b.system_prompt || '',
      messages,
      mediaList: b.media_list || [],
      tools: b.tools || [],
      responseFormat: b.response_format === 'json' ? 'json' : 'text',
      temperature: b.temperature !== undefined ? Number(b.temperature) : 0.4,
      maxTokens: b.max_tokens,
      byok: b.byok || null,
      preferredProvider: b.preferred_provider || null,
    })
    return ok(res, result)
  },

  json: async (req, res) => {
    const b = req.body || {}
    const messages = resolveMessages(b)
    if (!messages.length && !(Array.isArray(b.media_list) && b.media_list.length)) {
      throw new AppError('VALIDATION_ERROR', { message: 'messages atau prompt/text wajib diisi.' })
    }
    const result = await service.generateJson({
      app: req.appClient,
      systemPrompt: b.system_prompt || '',
      messages,
      mediaList: b.media_list || [],
      temperature: b.temperature !== undefined ? Number(b.temperature) : 0.2,
      maxTokens: b.max_tokens,
      byok: b.byok || null,
      preferredProvider: b.preferred_provider || null,
    })
    return ok(res, result)
  },

  transcribe: async (req, res) => {
    const b = req.body || {}
    const result = await service.transcribeAudio({
      app: req.appClient,
      base64: b.base64,
      mimeType: b.mime_type || b.mimeType || 'audio/ogg',
      language: b.language || 'id',
      byok: b.byok || null,
      preferredProvider: b.preferred_provider || null,
    })
    return ok(res, result)
  },
})

router.get('/status', ctrl.status)
router.post('/chat', ctrl.chat)
router.post('/json', ctrl.json)
router.post('/transcribe', ctrl.transcribe)

module.exports = router
