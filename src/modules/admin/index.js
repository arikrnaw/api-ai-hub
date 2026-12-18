const router = require('express').Router()
const { requireAdminKey } = require('../../middlewares/auth')
const { ok, created, wrapAll } = require('../../utils/response')
const service = require('./service')

router.use(requireAdminKey)

const ctrl = wrapAll({
  overview: async (req, res) => ok(res, await service.getOverview()),

  listApps: async (req, res) => ok(res, await service.listApps()),
  createApp: async (req, res) => created(res, await service.createApp(req.body || {})),
  updateApp: async (req, res) => ok(res, await service.updateApp(req.params.id, req.body || {})),
  rotateAppKey: async (req, res) => ok(res, await service.rotateAppKey(req.params.id)),
  deleteApp: async (req, res) => ok(res, await service.deleteApp(req.params.id)),

  listProviders: async (req, res) => ok(res, await service.listProviders()),
  upsertProvider: async (req, res) => ok(res, await service.upsertProvider(req.body || {})),
  testProvider: async (req, res) => ok(res, await service.testProvider(req.params.code)),

  listWaha: async (req, res) => ok(res, await service.listWahaInstances()),
  createWaha: async (req, res) => created(res, await service.createWahaInstance(req.body || {})),
  updateWaha: async (req, res) => ok(res, await service.updateWahaInstance(req.params.id, req.body || {})),
  deleteWaha: async (req, res) => ok(res, await service.deleteWahaInstance(req.params.id)),
  wahaHealth: async (req, res) => ok(res, await service.checkWahaHealth(req.params.code)),
  wahaTestSend: async (req, res) => ok(res, await service.testWahaSend({
    instanceCode: req.body?.instance_code || null,
    chatId: req.body?.chat_id || req.body?.to,
    text: req.body?.text,
  })),

  listRules: async (req, res) => ok(res, await service.listRoutingRules()),
  createRule: async (req, res) => created(res, await service.createRoutingRule(req.body || {})),
  updateRule: async (req, res) => ok(res, await service.updateRoutingRule(req.params.id, req.body || {})),
  deleteRule: async (req, res) => ok(res, await service.deleteRoutingRule(req.params.id)),

  aiLogs: async (req, res) => ok(res, await service.listAiLogs(req.query)),
  waLogs: async (req, res) => ok(res, await service.listWaLogs(req.query)),
})

router.get('/overview', ctrl.overview)

router.get('/apps', ctrl.listApps)
router.post('/apps', ctrl.createApp)
router.patch('/apps/:id', ctrl.updateApp)
router.post('/apps/:id/rotate-key', ctrl.rotateAppKey)
router.delete('/apps/:id', ctrl.deleteApp)

router.get('/providers', ctrl.listProviders)
router.put('/providers', ctrl.upsertProvider)
router.post('/providers/:code/test', ctrl.testProvider)

router.get('/waha-instances', ctrl.listWaha)
router.post('/waha-instances', ctrl.createWaha)
router.patch('/waha-instances/:id', ctrl.updateWaha)
router.delete('/waha-instances/:id', ctrl.deleteWaha)
router.get('/waha-instances/:code/health', ctrl.wahaHealth)
router.post('/waha-instances/test-send', ctrl.wahaTestSend)

router.get('/routing-rules', ctrl.listRules)
router.post('/routing-rules', ctrl.createRule)
router.patch('/routing-rules/:id', ctrl.updateRule)
router.delete('/routing-rules/:id', ctrl.deleteRule)

router.get('/logs/ai', ctrl.aiLogs)
router.get('/logs/wa', ctrl.waLogs)

module.exports = router
