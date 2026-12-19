// Shared Gemini call with retry. Free-tier models sometimes return
// 503 (high demand) or 429 (rate limit); waiting and retrying usually works.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function generateWithRetry(ai, model, contents, config) {
  const delays = [2000, 5000, 10000]
  let lastError

  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await ai.models.generateContent({ model, contents, config })
    } catch (error) {
      lastError = error
      const message = String(error.message || '')
      const retryable = message.includes('503') || message.includes('429') || message.includes('UNAVAILABLE') || message.includes('fetch failed')
      if (!retryable || attempt === delays.length) throw error
      await sleep(delays[attempt])
    }
  }

  throw lastError
}
