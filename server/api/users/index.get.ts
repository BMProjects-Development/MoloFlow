// server/api/users/index.get.ts
// Возвращает список пользователей только авторизованным администраторам и без чувствительных полей.
import { createError, defineEventHandler } from 'h3'
import User from '~~/server/models/user.model'
import { Enterprise } from '~~/server/models/enterprise.model'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, type UserRole } from '~/types/permissions'

const SAFE_USER_FIELDS = '_id name phone role twoFactorEnabled createdAt'

export default defineEventHandler(async (event) => {
    const identity = await requireSessionIdentity(event)
    const caller: any = await User.findById(identity.userId).select('_id role').lean()
    if (!caller) {
        throw createError({ statusCode: 401, message: 'Пользователь не найден', data: { code: 'SESSION_INVALID' } })
    }

    // Глобальный администратор может видеть список пользователей (без паролей и 2FA-секретов)
    if (caller.role === 'Администратор') {
        const users = await User.find().select(SAFE_USER_FIELDS).lean()
        return {
            users: users.map((u: any) => ({
                _id: String(u._id),
                name: u.name,
                phone: u.phone,
                role: u.role,
                twoFactorEnabled: Boolean(u.twoFactorEnabled),
                createdAt: u.createdAt
            }))
        }
    }

    // Администраторы и управляющие предприятий видят только участников СВОИХ предприятий
    const myEnterprises: any[] = await Enterprise.find({
        $or: [{ creatorId: caller._id }, { 'members.userId': caller._id }]
    })
        .select('creatorId members')
        .lean()

    const allowedMemberIds = new Set<string>()
    let hasAccessManage = false

    for (const ent of myEnterprises) {
        const isCreator = String(ent.creatorId || '') === String(caller._id)
        const me = (ent.members || []).find((m: any) => String(m.userId) === String(caller._id))
        const role = (isCreator ? 'Администратор' : me?.role || '') as UserRole
        const perms = ROLE_DEFAULT_PERMISSIONS[role] || []
        if (role === 'Администратор' || perms.includes(PERMISSIONS.ACCESS_MANAGE)) {
            hasAccessManage = true
            for (const m of ent.members || []) {
                if (m?.userId) allowedMemberIds.add(String(m.userId))
            }
        }
    }

    if (!hasAccessManage) {
        throw createError({ statusCode: 403, message: 'Недостаточно прав для просмотра списка пользователей' })
    }

    const users = allowedMemberIds.size
        ? await User.find({ _id: { $in: [...allowedMemberIds] } }).select(SAFE_USER_FIELDS).lean()
        : []

    return {
        users: users.map((u: any) => ({
            _id: String(u._id),
            name: u.name,
            phone: u.phone,
            role: u.role,
            twoFactorEnabled: Boolean(u.twoFactorEnabled),
            createdAt: u.createdAt
        }))
    }
})
