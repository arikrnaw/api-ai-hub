const ok = (res, data = null, { meta, status = 200 } = {}) => res.status(status).json({
  success: true,
  data,
  meta: { request_id: res.req?.id || null, ...(meta || {}) },
})

const created = (res, data, opts = {}) => ok(res, data, { ...opts, status: 201 })

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

const wrapAll = (handlers) => Object.fromEntries(
  Object.entries(handlers).map(([k, fn]) => [k, asyncHandler(fn)]),
)

module.exports = {
  ok, created, asyncHandler, wrapAll,
}
