const router = require('express').Router()
const { requireAppKey } = require('../../middlewares/auth')
const { ok, wrapAll } = require('../../utils/response')
const { AppError } = require('../../utils/errors')
const service = require('./service')

const ctrl = wrapAll({
  webhook: async (req, res) => {
    const secret = req.query.secret || req.get('x-webhook-secret') || ''
    const result = await service.handleWebhook({
      instanceCode: req.params.instanceCode,
      secret,
      event: req.body?.event || '',
      payload: req.body?.payload || {},
    })
    return ok(res, result)
  },

  send: async (req, res) => {
    const b = req.body || {}
    if (!b.chat_id && !b.to) {
      throw new AppError('VALIDATION_ERROR', { message: 'chat_id atau to wajib diisi.' })
    }
    if (!b.text) {
      throw new AppError('VALIDATION_ERROR', { message: 'text wajib diisi.' })
    }
    const result = await service.sendMessage({
      app: req.appClient,
      instanceCode: b.instance_code || null,
      chatId: b.chat_id || b.to,
      text: b.text,
      replyTo: b.reply_to || null,
      session: b.session || null,
      markAsBot: b.mark_as_bot !== false,
    })
    return ok(res, result)
  },

  sessions: async (req, res) => ok(
    res,
    await service.checkInstanceHealth(req.query.instance_code || null),
  ),
})

// Webhook WAHA masuk (autentikasi per-instance webhook_secret)
router.post('/webhook/:instanceCode', ctrl.webhook)

// Endpoint kirim WA & cek sesi (autentikasi App Key)
router.use(requireAppKey)
router.post('/send', ctrl.send)
router.get('/sessions', ctrl.sessions)

module.exports = router
