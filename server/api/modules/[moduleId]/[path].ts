import { defineEventHandler, getRouterParam, getQuery, readBody, createError } from 'h3'
import { getModuleSandbox } from '~~/app/utils/moduleSandbox'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { toHttpError } from '~~/server/utils/moloDb/access'
import { resolvePublicModule } from '~~/server/utils/modules/modules'

const PATH_RE = /^[A-Za-z0-9_\-/]{1,100}$/
const EXECUTION_TIMEOUT_MS = 25_000

// Серверный код модуля выполняется в изолированной песочнице.
// Доступ разрешён только авторизованным участникам предприятия-владельца модуля.
export default defineEventHandler(async (event) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
        const moduleId = getRouterParam(event, 'moduleId')
        const modulePath = getRouterParam(event, 'path') || 'index'
        if (!moduleId || !PATH_RE.test(modulePath) || modulePath.includes('..')) {
            throw createError({ statusCode: 400, message: 'Некорректный адрес модуля' })
        }

        const enterpriseId = await resolvePublicModule(event, moduleId, { requireEnterpriseMember: true })
        const access = await checkEnterpriseAccess(event, enterpriseId)
        const sandbox = await getModuleSandbox(moduleId, enterpriseId)

        const body = event.method === 'GET' ? null : await readBody(event).catch(() => null)
        const context = {
            path: modulePath,
            method: event.method,
            query: getQuery(event),
            body,
            user: {
                _id: access.userId,
                name: access.user?.name || '',
                role: access.effectiveRole
            }
        }

        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(
                () => reject(createError({ statusCode: 504, message: 'Превышено время выполнения модуля' })),
                EXECUTION_TIMEOUT_MS
            )
        })

        return await Promise.race([sandbox.executeFile(modulePath, context), timeoutPromise])
    } catch (e) {
        throw toHttpError(e)
    } finally {
        if (timer) clearTimeout(timer)
    }
})
