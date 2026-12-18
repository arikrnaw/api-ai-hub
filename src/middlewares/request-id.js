const crypto = require('crypto')

module.exports = (req, res, next) => {
  req.id = req.get('x-request-id') || crypto.randomUUID()
  res.setHeader('X-Request-ID', req.id)
  next()
}
