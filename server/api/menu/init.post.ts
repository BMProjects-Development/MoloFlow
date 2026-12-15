// server/api/menu/init.post.ts
// Ручная или повторная инициализация меню конкретного предприятия в его локальной базе данных.
// Требует роль Администратора или Управляющего данного предприятия.
import { defineEventHandler, getQuery, readBody, createError } from 'h3'
import { Types } from 'mongoose'
import { syncTenantMenu } from '~~/server/utils/seeds/defaultMenuSeed'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'

export default defineEventHandler(async (event) => {
    try {
        const query = getQuery(event)
        const body = (await readBody(event).catch(() => ({}))) || {}
        const enterpriseId = String(body.enterpriseId || query.enterpriseId || '').trim()
        const force = body.force === true || query.force === 'true'

        if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId)) {
            throw createError({
                statusCode: 400,
                message: 'Некорректный enterpriseId для инициализации меню'
            })
        }

        await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])

        await syncTenantMenu(enterpriseId, force)

        return {
            success: true,
            message: 'Меню предприятия успешно синхронизировано и обновлено',
            initialized: true
        }
    } catch (error: any) {
        if (error?.statusCode) throw error
        console.error('❌ Ошибка в POST /api/menu/init:', error.message)
        throw createError({
            statusCode: 500,
            message: error.message || 'Ошибка синхронизации меню'
        })
    }
})
