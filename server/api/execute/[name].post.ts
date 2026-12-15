// server/api/execute/[name].post.ts
// Выполнение серверного JS/TS-кода модуля в песочнице.
// Обязательно проверяет, что вызывающий пользователь — авторизованный участник предприятия-владельца модуля.
import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { Types } from 'mongoose'
import { getModuleSandbox } from '~~/app/utils/moduleSandbox'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { enterpriseOfModule, loadModule } from '~~/server/utils/modules/moduleLookup'
import { getTenantId } from '~~/server/utils/tenant/tenantContext'

const EXECUTION_TIMEOUT_MS = 25_000

export default defineEventHandler(async (event) => {
    const moduleId = getRouterParam(event, 'name')
    const body = (await readBody(event)) || {}
    const { fileName, data } = body

    if (!moduleId || !Types.ObjectId.isValid(moduleId)) {
        throw createError({ statusCode: 400, message: 'Некорректный moduleId' })
    }

    const hintEnterpriseId =
        (typeof data?.enterpriseId === 'string' && Types.ObjectId.isValid(data.enterpriseId) ? data.enterpriseId : null) ||
        getTenantId(event)

    const enterpriseId = await enterpriseOfModule(moduleId, hintEnterpriseId)
    if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId)) {
        throw createError({ statusCode: 404, message: 'Модуль не найден' })
    }

    // Обязательная проверка доступа к предприятию-владельцу модуля
    await checkEnterpriseAccess(event, String(enterpriseId))

    const mod: any = await loadModule(moduleId, enterpriseId, { lean: true })
    if (!mod) {
        throw createError({ statusCode: 404, message: 'Модуль не найден' })
    }

    // ── JS / TS через изолированную VM с таймаутом ──
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
        const sandbox = await getModuleSandbox(moduleId, String(enterpriseId))
        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(
                () => reject(createError({ statusCode: 504, message: 'Превышено время выполнения скрипта модуля' })),
                EXECUTION_TIMEOUT_MS
            )
        })
        const { result, logs, entries, actions } = await Promise.race([
            sandbox.executeFile(fileName, data || {}),
            timeoutPromise
        ])
        return { result, logs, entries, actions }
    } catch (error: any) {
        console.error('[Execute API Error]:', error.message)
        throw createError({
            statusCode: error.statusCode || 500,
            message: error.message || 'Script execution failed',
            data: {
                logs: error.data?.logs || [],
                entries: error.data?.entries || [],
                actions: error.data?.actions || []
            }
        })
    } finally {
        if (timer) clearTimeout(timer)
    }
})
