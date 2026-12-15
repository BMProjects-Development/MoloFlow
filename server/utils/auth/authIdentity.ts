// server/utils/auth/authIdentity.ts
// Единственный источник личности пользователя: подписанный JWT с активной серверной сессией (jti + tokenVersion).
// Токен предприятия (enterprises/login) и заголовки x-user-id личность НЕ задают.
import { createError, getCookie, getHeader, type H3Event } from 'h3'
import { SESSION_COOKIE, verifyUserSessionToken } from './sessionToken'

export interface SessionIdentity {
    userId: string
    jti?: string
    tokenVersion?: number
    source: 'context' | 'jwt'
}

/** Все токены, которые могут прийти с запросом: httpOnly-cookie и заголовок Authorization. */
export function extractCandidateTokens(event: H3Event): string[] {
    const out: string[] = []
    // Приоритет — httpOnly-cookie molo_session (недоступна JS/XSS)
    for (const name of [SESSION_COOKIE, 'token']) {
        const c = getCookie(event, name)
        if (c) out.push(c.trim())
    }
    const auth = getHeader(event, 'authorization')
    if (auth && /^Bearer\s+/i.test(auth)) {
        const raw = auth.replace(/^Bearer\s+/i, '').trim()
        if (raw && raw.includes('.')) out.push(raw)
    }
    return [...new Set(out.filter(Boolean))]
}

export async function resolveSessionIdentity(event: H3Event): Promise<SessionIdentity | null> {
    if (event.context._sessionIdentityResolved) {
        return (event.context.auth as SessionIdentity | null) ?? null
    }

    const ctxUser = event.context.user
    const ctxId = ctxUser?._id || ctxUser?.id
    if (ctxId && event.context._trustedContextUser === true) {
        const identity: SessionIdentity = { userId: String(ctxId), source: 'context' }
        event.context.auth = identity
        event.context._sessionIdentityResolved = true
        return identity
    }

    const tokens = extractCandidateTokens(event)
    for (const raw of tokens) {
        const verified = await verifyUserSessionToken(raw)
        if (verified) {
            const identity: SessionIdentity = {
                userId: verified.userId,
                jti: verified.jti,
                tokenVersion: verified.tokenVersion,
                source: 'jwt'
            }
            event.context.auth = identity
            event.context._sessionIdentityResolved = true
            return identity
        }
    }

    event.context.auth = null
    event.context._sessionIdentityResolved = true
    return null
}

/**
 * Требует действительную пользовательскую сессию или бросает 401 (с кодом SESSION_INVALID).
 */
export async function requireSessionIdentity(event: H3Event): Promise<SessionIdentity> {
    const identity = await resolveSessionIdentity(event)
    if (!identity?.userId) {
        throw createError({
            statusCode: 401,
            message: 'Требуется авторизация (сессия недействительна или истекла)',
            data: { code: 'SESSION_INVALID' }
        })
    }
    return identity
}
