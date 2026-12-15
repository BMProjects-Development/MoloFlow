// server/api/users/[id]/role.patch.ts
// PATCH /api/users/:id/role   body: { role }
// Назначает СИСТЕМНУЮ (глобальную) роль аккаунта.
// Право менять глобальную роль имеет ТОЛЬКО системный Администратор (User.role === 'Администратор').
// Администратор отдельного предприятия управляет ролями внутри своего предприятия через /api/enterprises/:id/members.
import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { Types } from 'mongoose'
import { User } from '~~/server/models/user.model'
import { publishAccessChange } from '~~/server/utils/auth/accessEvents'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { ROLE_DEFAULT_PERMISSIONS, type UserRole } from '~/types/permissions'

const VALID_ROLES = Object.keys(ROLE_DEFAULT_PERMISSIONS) as UserRole[]

export default defineEventHandler(async (event) => {
    const targetId = getRouterParam(event, 'id')
    const body: any = (await readBody(event)) || {}
    const role = body.role as UserRole

    if (!targetId || !Types.ObjectId.isValid(targetId)) {
        throw createError({ statusCode: 400, message: 'Некорректный ID пользователя' })
    }
    if (!role || !VALID_ROLES.includes(role)) {
        throw createError({ statusCode: 400, message: `Недопустимая роль. Доступно: ${VALID_ROLES.join(', ')}` })
    }

    // 1. Вызывающий определяется только по валидной серверной сессии
    const identity = await requireSessionIdentity(event)
    const caller: any = await User.findById(identity.userId).select('_id name role').lean()
    if (!caller) {
        throw createError({ statusCode: 401, message: 'Пользователь не найден', data: { code: 'SESSION_INVALID' } })
    }

    // 2. Глобальную роль в системе может менять ТОЛЬКО системный администратор
    if (caller.role !== 'Администратор') {
        throw createError({
            statusCode: 403,
            message: 'Назначать системную роль может только глобальный администратор платформы'
        })
    }

    // 3. Обновляем роль
    const updated: any = await User.findByIdAndUpdate(targetId, { $set: { role } }, { new: true })
        .select('_id name phone role')
        .lean()
    if (!updated) {
        throw createError({ statusCode: 404, message: 'Пользователь не найден' })
    }

    publishAccessChange('*', String(updated._id))

    return {
        success: true,
        message: `Роль изменена на «${role}»`,
        user: { _id: String(updated._id), name: updated.name, phone: updated.phone, role: updated.role }
    }
})
