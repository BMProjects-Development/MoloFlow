import { defineEventHandler, getRouterParam, setResponseHeader } from 'h3'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { onAnyAccessChange } from '~~/server/utils/auth/accessEvents'
import { User } from '~~/server/models/user.model'
import { ROLE_DEFAULT_PERMISSIONS } from '~/types/permissions'

// Поля, которые нельзя отдавать клиенту
const SENSITIVE_FIELDS = ['keypass', 'keyPass', 'password', 'passwordHash', 'token', 'secret', 'twoFactorSecret']

// Быстрый серверный кэш (TTL 5 секунд) для мгновенного ответа при параллельных запросах
const ME_CACHE_TTL_MS = 5000
const g = globalThis as unknown as {
    __moloMeCache?: Map<string, { at: number; data: any }>
    __moloMeCacheWired?: boolean
}
const meCache = (g.__moloMeCache ??= new Map<string, { at: number; data: any }>())

if (!g.__moloMeCacheWired) {
    g.__moloMeCacheWired = true
    onAnyAccessChange((p) => {
        if (p.enterpriseId === '*' || !p.userId) {
            meCache.clear()
        } else {
            meCache.delete(`${p.enterpriseId}:${p.userId}`)
        }
    })
}

/**
 * GET /api/enterprises/:id/me
 * Возвращает АКТУАЛЬНУЮ роль текущего пользователя в предприятии, права,
 * свежие данные пользователя и список участников. Клиент вызывает это при запуске,
 * при возврате фокуса и по таймеру, поэтому смена роли применяется без перезахода.
 */
export default defineEventHandler(async (event) => {
    setResponseHeader(event, 'Cache-Control', 'no-store')

    const enterpriseId = getRouterParam(event, 'id') as string
    const { enterprise, effectiveRole, user, userId } = await checkEnterpriseAccess(event, enterpriseId)

    const cacheKey = `${enterpriseId}:${userId}`
    const cached = meCache.get(cacheKey)
    if (cached && (Date.now() - cached.at < ME_CACHE_TTL_MS)) {
        return cached.data
    }

    const plain: any = typeof enterprise.toObject === 'function' ? enterprise.toObject() : { ...enterprise }
    for (const field of SENSITIVE_FIELDS) delete plain[field]

    const rawMembers: any[] = plain.members || []
    const memberIds = rawMembers.map(m => m.userId?._id || m.userId).filter(Boolean)
    const users = memberIds.length
        ? await User.find({ _id: { $in: memberIds } }).select('name phone').lean()
        : []
    const usersById = new Map(users.map((u: any) => [String(u._id), u]))

    const members = rawMembers.map((m) => {
        const id = String(m.userId?._id || m.userId)
        const u: any = usersById.get(id)
        return {
            userId: id,
            name: u?.name,
            phone: u?.phone,
            role: m.role,
            joinedAt: m.joinedAt
        }
    })

    const result = {
        role: effectiveRole,
        permissions: ROLE_DEFAULT_PERMISSIONS[effectiveRole] || [],
        user: {
            _id: String(userId),
            name: user?.name,
            phone: user?.phone,
            email: user?.email,
            role: user?.role
        },
        enterprise: { ...plain, _id: String(plain._id), members }
    }

    meCache.set(cacheKey, { at: Date.now(), data: result })
    if (meCache.size > 200) {
        const oldest = meCache.keys().next().value
        if (oldest) meCache.delete(oldest)
    }

    return result
})