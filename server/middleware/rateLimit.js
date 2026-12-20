// Rate limit by verified user id AND by IP, whichever hits first.
export function createRateLimit({ windowMs = 10 * 60 * 1000, maxPerUser = 10, maxPerIp = 20 } = {}) {
  const hits = new Map()
  function check(key, max, now) {
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs)
    if (list.length >= max) return false
    list.push(now)
    hits.set(key, list)
    return true
  }
  return function rateLimit(req, res, next) {
    const now = Date.now()
    const userKey = req.user?.id ? `user:${req.user.id}` : null
    const ipKey = `ip:${req.ip || 'unknown'}`
    if (userKey && !check(userKey, maxPerUser, now)) {
      return res.status(429).json({ ok: false, error: 'Too many generations. Please wait a few minutes.' })
    }
    if (!check(ipKey, maxPerIp, now)) {
      return res.status(429).json({ ok: false, error: 'Too many generations. Please wait a few minutes.' })
    }
    next()
  }
}
