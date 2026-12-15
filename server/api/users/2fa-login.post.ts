// server/api/users/2fa-login.post.ts
// Второй шаг входа: проверяет подписанный preAuthToken (подтверждение пройденного пароля)
// и 6-значный код Google Authenticator. При успехе создаёт серверную сессию и ставит httpOnly-cookie.
import { createError, defineEventHandler, getHeader, readBody } from 'h3'
import User from '~~/server/models/user.model'
import { verifyTotp } from '~~/server/utils/auth/totp'
import { issueUserSession, setSessionCookie, verifyPre2FAToken } from '~~/server/utils/auth/sessionToken'
import { enforceRateLimit, getClientIp, resetRateLimit } from '~~/server/utils/security/rateLimit'

export default defineEventHandler(async (event) => {
    const body = (await readBody(event)) || {}
    const preAuthToken = typeof body.preAuthToken === 'string' ? body.preAuthToken.trim() : ''
    const code = typeof body.token === 'string' ? body.token.trim().replace(/\s+/g, '') : ''
    const loginType = typeof body.loginType === 'string' ? body.loginType : undefined

    if (!preAuthToken || !code) {
        throw createError({ statusCode: 400, message: 'Недостаточно данных для верификации (требуется повторный вход)' })
    }
    if (!/^\d{6}$/.test(code)) {
        throw createError({ statusCode: 400, message: 'Код должен состоять из 6 цифр' })
    }

    // Обязательная проверка challenge-токена от шага проверки пароля
    const challenge = await verifyPre2FAToken(preAuthToken)
    if (!challenge) {
        throw createError({ statusCode: 401, message: 'Время подтверждения входа истекло. Введите логин и пароль заново.' })
    }

    const ip = getClientIp(event)
    const rateKey = `${ip}:${challenge.userId}`
    enforceRateLimit({
        scope: '2fa-login',
        key: rateKey,
        max: 6,
        windowMs: 10 * 60 * 1000,
        message: 'Слишком много неверных кодов 2FA. Повторите через несколько минут.'
    })

    const user: any = await User.findById(challenge.userId).select('+twoFactorSecret')
    if (!user || !user.twoFactorSecret) {
        throw createError({ statusCode: 401, message: '2FA не сконфигурирована' })
    }

    const isValid = await verifyTotp(code, user.twoFactorSecret)
    if (!isValid) {
        throw createError({ statusCode: 401, message: 'Неверный код Google Authenticator' })
    }

    resetRateLimit('2fa-login', rateKey)

    if (challenge.isFirstTime || !user.twoFactorEnabled) {
        user.twoFactorEnabled = true
        await user.save()
    }

    const tokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0
    const session = await issueUserSession(String(user._id), tokenVersion, {
        ip,
        userAgent: getHeader(event, 'user-agent') || ''
    })
    setSessionCookie(event, session.token)

    return {
        success: true,
        user: {
            _id: String(user._id),
            name: user.name,
            role: user.role,
            phone: user.phone || '',
            email: user.email || ''
        },
        loginType,
        message: 'Вход выполнен успешно'
    }
})
