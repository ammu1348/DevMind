// Server-side Supabase JWT verification.
// The frontend sends the user's access token; we ask Supabase who it
// belongs to. We never trust a user id sent by the frontend.
export function createRequireAuth({ fetchImpl = fetch, supabaseUrl, anonKey } = {}) {
  return async function requireAuth(req, res, next) {
    const url = supabaseUrl ?? process.env.SUPABASE_URL
    const key = anonKey ?? process.env.SUPABASE_ANON_KEY
    if (!url || !key) {
      return res.status(503).json({ ok: false, error: 'Auth is not configured on the server.' })
    }
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : null
    if (!token) {
      return res.status(401).json({ ok: false, error: 'Login required.' })
    }
    try {
      const response = await fetchImpl(`${url}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${token}` },
      })
      if (!response.ok) {
        return res.status(401).json({ ok: false, error: 'Session expired or invalid. Please login again.' })
      }
      const user = await response.json()
      if (!user?.id) {
        return res.status(401).json({ ok: false, error: 'Session expired or invalid. Please login again.' })
      }
      req.user = { id: user.id, email: user.email }
      next()
    } catch {
      return res.status(503).json({ ok: false, error: 'Could not verify login. Try again.' })
    }
  }
}

export const requireAuth = createRequireAuth()
