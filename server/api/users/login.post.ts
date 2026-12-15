// server/api/users/login.post.ts
// Первый шаг входа: проверка имени и пароля. При успехе выдаёт подписанный preAuthToken (TTL 5 мин)
// для обязательной верификации на шаге 2FA (/api/users/2fa-login).
import bcrypt from 'bcrypt'
import { createError, defineEventHandler, readBody } from 'h3'
import User from '~~/server/models/user.model'
import { authenticator } from '~~/server/utils/auth/totp'
import { issuePre2FAToken } from '~~/server/utils/auth/sessionToken'
import { enforceRateLimit, getClientIp, resetRateLimit } from '~~/server/utils/security/rateLimit'

export default defineEventHandler(async (event) => {
    const body = (await readBody(event)) || {}
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const password = typeof body.password === 'string' ? body.password : ''

    if (!name || !password) {
        throw createError({ statusCode: 400, message: 'Имя и пароль обязательны' })
    }

    const ip = getClientIp(event)
    enforceRateLimit({
        scope: 'login:ip',
        key: ip,
        max: 30,
        windowMs: 15 * 60 * 1000,
        message: 'Слишком много попыток входа. Повторите позже.'
    })
    enforceRateLimit({
        scope: 'login:account',
        key: `${ip}:${name.toLowerCase()}`,
        max: 10,
        windowMs: 15 * 60 * 1000,
        message: 'Слишком много неудачных попыток входа. Повторите через несколько минут.'
    })

    const user: any = await User.findOne({ name }).select('+password +twoFactorSecret')
    if (!user || !user.password) {
        throw createError({ statusCode: 401, message: 'Неверное имя пользователя или пароль' })
    }

    const isValidPassword = await bcrypt.compare(password, user.password)
    if (!isValidPassword) {
        throw createError({ statusCode: 401, message: 'Неверное имя пользователя или пароль' })
    }

    resetRateLimit('login:account', `${ip}:${name.toLowerCase()}`)

    // 2FA ещё не подтверждена
    if (!user.twoFactorEnabled || !user.twoFactorSecret) {
        let secret = user.twoFactorSecret
        if (!secret) {
            secret = authenticator.generateSecret()
            user.twoFactorSecret = secret
            user.twoFactorEnabled = false
            await user.save()
        }

        const preAuthToken = await issuePre2FAToken(String(user._id), true)
        return {
            requires2FA: true,
            isFirstTime: true,
            userId: String(user._id),
            preAuthToken,
            secret,
            message: 'Первый вход. Настройте Google Authenticator'
        }
    }

    const preAuthToken = await issuePre2FAToken(String(user._id), false)
    return {
        requires2FA: true,
        isFirstTime: false,
        userId: String(user._id),
        preAuthToken,
        message: 'Введите код из Google Authenticator'
    }
})
