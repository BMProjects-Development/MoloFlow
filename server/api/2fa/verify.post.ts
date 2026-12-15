// server/api/2fa/verify.post.ts
// Подтверждение и включение 2FA ТОЛЬКО для текущего авторизованного пользователя.
// Секрет берётся строго из подписанного setupToken (выданного в /api/2fa/setup для этого же userId).
import { createError, defineEventHandler, getHeader, readBody } from 'h3'
import User from '~~/server/models/user.model'
import { verifyTotp } from '~~/server/utils/auth/totp'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import {
    issueUserSession,
    revokeAllUserSessions,
    setSessionCookie,
    verifySetup2FAToken
} from '~~/server/utils/auth/sessionToken'
import { enforceRateLimit, getClientIp, resetRateLimit } from '~~/server/utils/security/rateLimit'

export default defineEventHandler(async (event) => {
    const identity = await requireSessionIdentity(event)
    const body = (await readBody(event)) || {}

    if (body.userId && String(body.userId) !== identity.userId) {
        throw createError({ statusCode: 403, message: 'Нельзя изменять 2FA другого пользователя' })
    }

    const token = typeof body.token === 'string' ? body.token.trim().replace(/\s+/g, '') : ''
    const setupToken = typeof body.setupToken === 'string' ? body.setupToken.trim() : ''

    if (!token || !setupToken) {
        throw createError({ statusCode: 400, message: 'Требуется код подтверждения и подписанный setupToken' })
    }
    if (!/^\d{6}$/.test(token)) {
        throw createError({ statusCode: 400, message: 'Код должен состоять из 6 цифр' })
    }

    const ip = getClientIp(event)
    const rateKey = `${ip}:${identity.userId}`
    enforceRateLimit({
        scope: '2fa-verify',
        key: rateKey,
        max: 6,
        windowMs: 10 * 60 * 1000,
        message: 'Слишком много попыток подтверждения 2FA. Повторите позже.'
    })

    const verifiedSetup = await verifySetup2FAToken(setupToken)
    if (!verifiedSetup || verifiedSetup.userId !== identity.userId) {
        throw createError({ statusCode: 401, message: 'Токен настройки 2FA истёк или недействителен. Начните настройку заново.' })
    }

    const isValid = await verifyTotp(token, verifiedSetup.secret)
    if (!isValid) {
        throw createError({ statusCode: 400, message: 'Неверный код' })
    }

    resetRateLimit('2fa-verify', rateKey)

    await User.findByIdAndUpdate(identity.userId, {
        $set: {
            twoFactorSecret: verifiedSetup.secret,
            twoFactorEnabled: true
        }
    })

    // Отзываем все старые сессии пользователя и выпускаем свежую для текущего устройства
    const nextTv = await revokeAllUserSessions(identity.userId)
    const freshSession = await issueUserSession(identity.userId, nextTv, {
        ip,
        userAgent: getHeader(event, 'user-agent') || ''
    })
    setSessionCookie(event, freshSession.token)

    return { success: true, message: '2FA успешно настроена' }
})
