import { H3Event, createError, getHeader, getQuery, getRouterParam } from 'h3'
import jwt from 'jsonwebtoken'
import { getCachedSigningKeySync, verifyEnterpriseToken } from '~~/server/utils/auth/sessionToken'

const OID_RE = /^[a-f0-9]{24}$/i

function extractEnterpriseIdFromRawTokenSync(token: string): string | null {
    const key = getCachedSigningKeySync('enterprise')
    if (!key) return null
    try {
        const decoded: any = jwt.verify(token, key, {
            algorithms: ['HS256'],
            issuer: 'moloflow',
            audience: 'moloflow-api'
        })
        const entId = decoded?.type === 'enterprise' ? (decoded?.enterpriseId || decoded?.tenantId) : null
        return entId && OID_RE.test(String(entId)) ? String(entId) : null
    } catch {
        return null
    }
}

export function getTenantId(event: H3Event): string | null {
    // 1. Из контекста h3 (установленного middleware)
    if (event.context.enterpriseId && OID_RE.test(String(event.context.enterpriseId))) {
        return String(event.context.enterpriseId)
    }

    // 2. Из параметров маршрута (:id или :enterpriseId)
    const param = getRouterParam(event, 'enterpriseId') || getRouterParam(event, 'id')
    if (param && OID_RE.test(param)) {
        event.context.enterpriseId = param
        return param
    }

    // 3. Из заголовка x-enterprise-id (подставляется автоматически клиентом)
    const headerId = getHeader(event, 'x-enterprise-id')
    if (headerId && OID_RE.test(headerId)) {
        event.context.enterpriseId = headerId
        return headerId
    }

    // 4. Из токена предприятия (x-enterprise-token)
    const token = getHeader(event, 'x-enterprise-token')?.replace(/^Bearer\s+/i, '').trim()
    if (token) {
        const entId = extractEnterpriseIdFromRawTokenSync(token)
        if (entId) {
            event.context.enterpriseId = entId
            return entId
        }
    }

    // 5. Из query (?enterpriseId=...)
    const qId = getQuery(event).enterpriseId
    if (typeof qId === 'string' && OID_RE.test(qId.trim())) {
        const clean = qId.trim()
        event.context.enterpriseId = clean
        return clean
    }

    return null
}

/** Асинхронный вариант для middleware: при наличии x-enterprise-token верифицирует его через системный ключ. */
export async function resolveTenantId(event: H3Event): Promise<string | null> {
    const syncId = getTenantId(event)
    if (syncId) return syncId

    const token = getHeader(event, 'x-enterprise-token')?.replace(/^Bearer\s+/i, '').trim()
    if (token) {
        const verified = await verifyEnterpriseToken(token)
        if (verified?.enterpriseId) {
            event.context.enterpriseId = verified.enterpriseId
            return verified.enterpriseId
        }
    }
    return null
}

export function requireTenantId(event: H3Event): string {
    const id = getTenantId(event)
    if (!id) {
        throw createError({
            statusCode: 400,
            message: 'Не указан enterpriseId предприятия (контекст предприятия не найден)'
        })
    }
    return id
}
