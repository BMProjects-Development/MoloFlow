function decodeJwtPayload(token: string): any | null {
    try {
        const part = token.split('.')[1]
        if (!part) return null
        const json = decodeURIComponent(
            atob(part.replace(/-/g, '+').replace(/_/g, '/'))
                .split('')
                .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                .join('')
        )
        return JSON.parse(json)
    } catch {
        return null
    }
}

const isClient = typeof globalThis !== 'undefined' && typeof (globalThis as any).window !== 'undefined'

export function resolveAuthToken(): string | null {
    if (!isClient || typeof localStorage === 'undefined') return null
    return localStorage.getItem('token') || localStorage.getItem('enterprise_token') || null
}

export function resolveUserId(storeUserId?: string | null): string | null {
    if (storeUserId) return String(storeUserId)
    if (!isClient || typeof localStorage === 'undefined') return null
    try {
        const raw = localStorage.getItem('user')
        if (raw) {
            const u = JSON.parse(raw)
            const id = u?._id || u?.id || u?.userId
            if (id) return String(id)
        }
    } catch {}
    const direct = localStorage.getItem('userId')
    if (direct) return String(direct)
    const token = resolveAuthToken()
    if (token) {
        const payload = decodeJwtPayload(token)
        const id = payload?.userId || payload?._id || payload?.id
        if (id) return String(id)
    }
    return null
}

export function resolveUserName(): string | null {
    if (!isClient || typeof localStorage === 'undefined') return null
    try {
        const raw = localStorage.getItem('user')
        if (raw) {
            const name = JSON.parse(raw)?.name
            if (name) return String(name)
        }
    } catch {}
    return null
}

/**
 * Собирает клиентские заголовки контекста.
 * Личность пользователя подтверждается httpOnly-cookie molo_session (не сырым userId).
 */
export function buildAuthHeaders(_storeUserId?: string | null): Record<string, string> {
    const headers: Record<string, string> = {}
    if (!isClient || typeof localStorage === 'undefined') return headers

    const enterpriseToken = localStorage.getItem('enterprise_token')
    if (enterpriseToken && enterpriseToken.includes('.')) {
        headers['x-enterprise-token'] = enterpriseToken
    }
    const userToken = localStorage.getItem('token')
    if (userToken && userToken.includes('.')) {
        headers['Authorization'] = `Bearer ${userToken}`
    }
    return headers
}
