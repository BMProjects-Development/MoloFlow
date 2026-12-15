import { createError, defineEventHandler } from 'h3'
import { ensureMongoConnected, isMongoConnected } from '~~/server/utils/db/mongoHealth'

const SKIP_PATHS = [
    '/api/system/health',
    '/api/system/version-check'
]

export default defineEventHandler(async (event) => {
    const path = event.path || ''
    if (!path.startsWith('/api/')) return
    if (SKIP_PATHS.some((prefix) => path.startsWith(prefix))) return
    if (isMongoConnected()) return

    const uri = (() => {
        try {
            return String(useRuntimeConfig()?.mongodb || process.env.MONGODB_URI || '')
        } catch {
            return process.env.MONGODB_URI || ''
        }
    })()

    if (!uri) return

    const ok = await ensureMongoConnected({ timeoutMs: 3000 })
    if (!ok) {
        throw createError({
            statusCode: 503,
            statusMessage: 'Service Unavailable',
            message: 'MongoDB временно недоступна (нет подключения к сети)'
        })
    }
})
