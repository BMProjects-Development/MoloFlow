// server/api/workspace/api-proxy.post.ts
// Серверный HTTP-прокси для импорта данных и внешних API-запросов.
// Требует действительную авторизованную сессию и защищён от SSRF (DNS-pinning + запрет внутренних сетей).
import { createError, defineEventHandler, readBody } from 'h3'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { parseSafeHttpUrl, safePinnedFetch } from '~~/server/utils/security/ssrf'

const MAX_BYTES = 10 * 1024 * 1024 // 10 МБ на ответ
const TIMEOUT_MS = 60_000 // 60 секунд
const MAX_REDIRECTS = 3
const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']
const FORBIDDEN_HEADERS = new Set([
    'host',
    'content-length',
    'connection',
    'transfer-encoding',
    'cookie',
    'proxy-authorization',
    'x-forwarded-for',
    'x-real-ip'
])

export default defineEventHandler(async (event) => {
    // Прокси доступен только авторизованным пользователям
    await requireSessionIdentity(event)

    const input = await readBody<{
        url?: string
        method?: string
        headers?: Record<string, string>
        body?: string
    }>(event)

    const method = String(input?.method || 'GET').toUpperCase()
    if (!ALLOWED_METHODS.includes(method)) {
        throw createError({ statusCode: 400, message: `Метод ${method} не поддерживается` })
    }

    const url = parseSafeHttpUrl(String(input?.url || ''))

    const headers: Record<string, string> = {
        Accept: 'application/json, text/csv;q=0.8, */*;q=0.5'
    }
    for (const [k, v] of Object.entries(input?.headers || {})) {
        const key = String(k).trim()
        if (!key || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue
        // Защита от инъекции CRLF в заголовках
        if (/[\r\n]/.test(key) || /[\r\n]/.test(String(v))) continue
        headers[key] = String(v)
    }

    const body = ['POST', 'PUT', 'PATCH'].includes(method) && input?.body ? String(input.body) : undefined
    if (body) {
        headers['Content-Length'] = String(Buffer.byteLength(body))
        if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
            headers['Content-Type'] = 'application/json'
        }
    } else if (['POST', 'PUT', 'PATCH'].includes(method)) {
        headers['Content-Length'] = '0'
    }

    try {
        const res = await safePinnedFetch({
            url,
            method,
            headers,
            body,
            maxBytes: MAX_BYTES,
            timeoutMs: TIMEOUT_MS,
            maxRedirects: MAX_REDIRECTS
        })

        return {
            status: res.status,
            contentType: String(res.headers['content-type'] || ''),
            text: res.body.toString('utf8')
        }
    } catch (e: any) {
        if (e?.statusCode) throw e
        const msg = e?.message === 'too_large'
            ? 'Ответ больше 10 МБ'
            : e?.message === 'timeout'
                ? 'API не ответил за 60 секунд'
                : `Не удалось выполнить запрос: ${e?.code || e?.message || 'ошибка сети'}`
        throw createError({ statusCode: 502, message: msg })
    }
})
