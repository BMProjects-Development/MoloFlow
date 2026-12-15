// server/api/enterprises/index.get.ts
// Возвращает список предприятий, доступных текущему авторизованному пользователю (без keypass).
import { createError, defineEventHandler } from 'h3'
import { Types } from 'mongoose'
import { Enterprise } from '~~/server/models/enterprise.model'
import { User } from '~~/server/models/user.model'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'

export default defineEventHandler(async (event) => {
    const identity = await requireSessionIdentity(event)
    const user: any = await User.findById(identity.userId).select('_id role').lean()
    if (!user) {
        throw createError({ statusCode: 401, message: 'Пользователь не найден', data: { code: 'SESSION_INVALID' } })
    }

    const filter = user.role === 'Администратор'
        ? {}
        : {
            $or: [
                { creatorId: new Types.ObjectId(identity.userId) },
                { 'members.userId': new Types.ObjectId(identity.userId) }
            ]
        }

    const enterprises = await Enterprise.find(filter)
        .select('enterpriseName inn ownershipForm status createdAt')
        .lean()

    return { enterprises }
})
