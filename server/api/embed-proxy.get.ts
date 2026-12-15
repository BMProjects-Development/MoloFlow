// server/api/embed-proxy.get.ts
// Защищённый прокси встраиваемых страниц:
// 1. Требует авторизованную сессию.
// 2. Защищён от SSRF (DNS-pinning + блокировка loopback/LAN/metadata IP).
// 3. Принудительно изолирует возвращаемый HTML в песочнице CSP sandbox (без allow-same-origin),
//    чтобы внешний ресурс не мог выполнить XSS в origin MoloFlow и прочитать куки/хранилище.
import { defineEventHandler, getQuery, createError, setHeader } from 'h3'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { parseSafeHttpUrl, safePinnedFetch } from '~~/server/utils/security/ssrf'

const MAX_BYTES = 10 * 1024 * 1024
const TIMEOUT_MS = 20_000

export default defineEventHandler(async (event) => {
    await requireSessionIdentity(event)

    const query = getQuery(event)
    const targetUrl = parseSafeHttpUrl(String(query.url || ''))

    try {
        const upstream = await safePinnedFetch({
            url: targetUrl,
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            },
            maxBytes: MAX_BYTES,
            timeoutMs: TIMEOUT_MS,
            maxRedirects: 3
        })

        const contentType = String(upstream.headers['content-type'] || 'text/html; charset=utf-8')
        setHeader(event, 'Content-Type', contentType)
        setHeader(event, 'X-Content-Type-Options', 'nosniff')
        // Изолированный opaque origin: скрипты внешней страницы работают, но не имеют доступа к origin/cookies MoloFlow
        setHeader(event, 'Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups')

        event.node.res.removeHeader('X-Frame-Options')
        return upstream.body
    } catch (err: any) {
        if (err?.statusCode) throw err
        throw createError({
            statusCode: 502,
            message: `Ошибка подключения к ресурсу: ${err?.message || err}`
        })
    }
})
