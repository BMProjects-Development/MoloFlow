// server/api/2fa/setup.post.ts
// Генерация секрета 2FA ТОЛЬКО для текущего авторизованного пользователя.
// Возвращает подписанный setupToken, привязанный к session.userId и сгенерированному secret.
import { createError, defineEventHandler, readBody } from 'h3'
import User from '~~/server/models/user.model'
import { authenticator } from '~~/server/utils/auth/totp'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { issueSetup2FAToken } from '~~/server/utils/auth/sessionToken'

export default defineEventHandler(async (event) => {
    const identity = await requireSessionIdentity(event)
    const body = (await readBody(event).catch(() => ({}))) || {}

    // Запрещаем запрашивать 2FA для чужого userId
    if (body.userId && String(body.userId) !== identity.userId) {
        throw createError({ statusCode: 403, message: 'Нельзя настраивать 2FA для другого пользователя' })
    }

    const user: any = await User.findById(identity.userId).select('_id name').lean()
    if (!user) {
        throw createError({ statusCode: 404, message: 'Пользователь не найден' })
    }

    const secret = authenticator.generateSecret()
    const otpauth = authenticator.keyuri(user.name, 'MoloFlow', secret)
    const setupToken = await issueSetup2FAToken(identity.userId, secret)

    return {
        secret,
        otpauth,
        setupToken,
        message: 'Отсканируйте QR-код в Google Authenticator'
    }
})
