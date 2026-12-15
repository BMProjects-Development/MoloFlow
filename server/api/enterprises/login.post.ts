// server/api/enterprises/login.post.ts
// Вход авторизованного пользователя в предприятие по ИНН и ключу доступа.
// Проверяет членство пользователя в предприятии и выдаёт подписанный enterprise-токен.
import bcrypt from 'bcrypt'
import { createError, defineEventHandler, readBody } from 'h3'
import Enterprise from '~~/server/models/enterprise.model'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { issueEnterpriseToken } from '~~/server/utils/auth/sessionToken'
import { enforceRateLimit, getClientIp, resetRateLimit } from '~~/server/utils/security/rateLimit'

export default defineEventHandler(async (event) => {
    try {
        const identity = await requireSessionIdentity(event)
        const body = (await readBody(event)) || {}
        const inn = typeof body.inn === 'string' || typeof body.inn === 'number' ? String(body.inn).trim() : ''
        const keypass = typeof body.keypass === 'string' ? body.keypass : ''

        if (!inn || !keypass) {
            throw createError({ statusCode: 400, message: 'ИНН и код доступа обязательны' })
        }

        const ip = getClientIp(event)
        const rateKey = `${ip}:${identity.userId}:${inn}`
        enforceRateLimit({
            scope: 'ent-login',
            key: rateKey,
            max: 10,
            windowMs: 15 * 60 * 1000,
            message: 'Слишком много попыток входа в предприятие. Повторите позже.'
        })

        const enterprise: any = await Enterprise.findOne({ inn })
        if (!enterprise) {
            throw createError({ statusCode: 401, message: 'Неверный ИНН или код доступа' })
        }
        if (enterprise.status && enterprise.status !== 'active') {
            throw createError({ statusCode: 409, message: 'Предприятие ещё не готово к работе' })
        }

        const ok = await bcrypt.compare(keypass, enterprise.keypass)
        if (!ok) {
            throw createError({ statusCode: 401, message: 'Неверный ИНН или код доступа' })
        }

        // Проверяем, что текущий пользователь действительно имеет доступ к этому предприятию
        await checkEnterpriseAccess(event, String(enterprise._id))

        resetRateLimit('ent-login', rateKey)

        const token = await issueEnterpriseToken(String(enterprise._id))

        return {
            statusCode: 200,
            message: 'Вход выполнен успешно',
            token,
            enterprise: {
                _id: String(enterprise._id),
                enterpriseName: enterprise.enterpriseName,
                inn: enterprise.inn,
                ownershipForm: enterprise.ownershipForm
            }
        }
    } catch (error: any) {
        if (error.statusCode) throw error
        console.error('Ошибка входа в предприятие:', error)
        throw createError({ statusCode: 500, message: 'Внутренняя ошибка сервера' })
    }
})
