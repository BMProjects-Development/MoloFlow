import bcrypt from 'bcrypt'
import { createError, defineEventHandler, readBody } from 'h3'
import User from '~~/server/models/user.model'
import { enforceRateLimit, getClientIp } from '~~/server/utils/security/rateLimit'

export default defineEventHandler(async (event) => {
    const ip = getClientIp(event)
    enforceRateLimit({
        scope: 'register',
        key: ip,
        max: 15,
        windowMs: 60 * 60 * 1000,
        message: 'Слишком много регистраций с этого адреса. Повторите позже.'
    })

    const body = (await readBody(event)) || {}
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const password = typeof body.password === 'string' ? body.password : ''
    const phone = typeof body.phone === 'string' ? body.phone.trim() : ''

    if (!name || name.length < 2 || name.length > 100) {
        throw createError({ statusCode: 400, message: 'Имя пользователя должно быть от 2 до 100 символов' })
    }
    if (!password || password.length < 6 || password.length > 200) {
        throw createError({ statusCode: 400, message: 'Пароль должен содержать от 6 до 200 символов' })
    }
    if (!phone || phone.length < 5 || phone.length > 30) {
        throw createError({ statusCode: 400, message: 'Укажите корректный номер телефона' })
    }

    const existingUser = await User.findOne({ name }).select('_id').lean()
    if (existingUser) {
        throw createError({ statusCode: 400, message: 'Пользователь уже существует' })
    }

    const hashedPassword = await bcrypt.hash(password, 12)

    // Глобальная роль при самостоятельной регистрации всегда фиксирована
    const newUser = new User({
        name,
        password: hashedPassword,
        phone,
        role: 'Пользователь',
        tokenVersion: 0
    })

    try {
        await newUser.save()
        return {
            statusCode: 200,
            message: 'Пользователь успешно создан',
            user: {
                _id: String(newUser._id),
                name: newUser.name,
                role: newUser.role,
                phone: newUser.phone
            }
        }
    } catch (error: any) {
        console.error('Ошибка при сохранении пользователя:', error)
        if (error.code === 11000) {
            throw createError({ statusCode: 400, message: 'Данный пользователь уже существует' })
        }
        throw createError({ statusCode: 500, message: 'Произошла ошибка при регистрации' })
    }
})
