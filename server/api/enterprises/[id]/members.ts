// server/api/enterprises/[id]/members.ts
// Управление участниками предприятия с проверкой checkEnterpriseAccess,
// белым списком ролей, защитой от повышения привилегий и без перезаписи глобальной роли User.role.
import { defineEventHandler, getRouterParam, readBody, getQuery, createError } from 'h3'
import mongoose, { Types } from 'mongoose'
import { Enterprise } from '~~/server/models/enterprise.model'
import { User } from '~~/server/models/user.model'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { publishAccessChange } from '~~/server/utils/auth/accessEvents'
import { escapeRegex } from '~~/server/utils/moloDb/query'
import { PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, type UserRole } from '~/types/permissions'

const VALID_ROLES = Object.keys(ROLE_DEFAULT_PERMISSIONS) as UserRole[]

async function resolveEnterpriseId(rawId: string): Promise<string> {
    const clean = String(rawId || '').trim()
    if (!clean) {
        throw createError({ statusCode: 400, message: 'Не передан ID предприятия' })
    }
    if (Types.ObjectId.isValid(clean)) {
        return clean
    }
    // Поддержка поиска по ИНН, если передан ИНН — с последующей обязательной проверкой прав по _id
    const ent: any = await Enterprise.findOne({ inn: clean }).select('_id').lean()
    if (!ent) {
        throw createError({ statusCode: 404, message: 'Предприятие не найдено' })
    }
    return String(ent._id)
}

export default defineEventHandler(async (event) => {
    const rawId = getRouterParam(event, 'id')
    const method = (event.node.req.method || 'GET').toUpperCase()

    if (!rawId) {
        throw createError({ statusCode: 400, message: 'Не передан ID предприятия' })
    }

    const enterpriseId = await resolveEnterpriseId(rawId)

    // GET: поиск пользователей для выдачи доступа или список текущих участников
    if (method === 'GET') {
        const query = getQuery(event)
        const search = query.search ? String(query.search).trim().slice(0, 100) : ''

        // Поиск пользователей системы разрешён только тем, кто имеет право ACCESS_MANAGE в этом предприятии
        if (search) {
            await checkEnterpriseAccess(event, enterpriseId, {
                requiredPermission: PERMISSIONS.ACCESS_MANAGE
            })

            if (search.length < 2) {
                return { users: [] }
            }

            const escapedSearch = escapeRegex(search)
            const cleanPhone = search.replace(/\D/g, '')
            const orConds: any[] = [{ name: { $regex: escapedSearch, $options: 'i' } }]
            if (cleanPhone.length >= 2) {
                orConds.push({ phone: { $regex: escapeRegex(cleanPhone) } })
            }

            const users = await User.find({ $or: orConds })
                .select('_id name phone role')
                .limit(15)
                .lean()

            return {
                users: users.map((u: any) => ({
                    _id: String(u._id),
                    name: u.name,
                    phone: u.phone,
                    role: u.role
                }))
            }
        }

        // Список участников доступен любому авторизованному участнику данного предприятия
        const { enterprise } = await checkEnterpriseAccess(event, enterpriseId)

        const memberList = enterprise.members || []
        if (memberList.length === 0) {
            return {
                enterpriseName: enterprise.enterpriseName,
                members: []
            }
        }

        const userIds = memberList.map((m: any) => m.userId)
        const users = await User.find({ _id: { $in: userIds } }).select('_id name phone role').lean()
        const usersMap = new Map(users.map((u: any) => [String(u._id), u]))

        const resultMembers = memberList.map((m: any) => {
            const uStr = String(m.userId)
            const uData: any = usersMap.get(uStr)
            return {
                userId: uStr,
                name: uData?.name || 'Пользователь',
                phone: uData?.phone || '—',
                role: m.role || 'Сотрудник',
                joinedAt: m.joinedAt
            }
        })

        return {
            enterpriseName: enterprise.enterpriseName,
            members: resultMembers
        }
    }

    // POST: добавление сотрудника или смена его роли внутри предприятия
    if (method === 'POST') {
        const { enterprise, effectiveRole, userId: callerId } = await checkEnterpriseAccess(event, enterpriseId, {
            requiredPermission: PERMISSIONS.ACCESS_MANAGE
        })

        const body = (await readBody(event)) || {}
        const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : ''
        const targetRole = (typeof body.role === 'string' ? body.role.trim() : 'Сотрудник') as UserRole

        if (!targetUserId || !Types.ObjectId.isValid(targetUserId)) {
            throw createError({ statusCode: 400, message: 'Передан некорректный userId' })
        }
        if (!VALID_ROLES.includes(targetRole)) {
            throw createError({ statusCode: 400, message: `Недопустимая роль. Доступно: ${VALID_ROLES.join(', ')}` })
        }

        const targetUserExists = await User.exists({ _id: targetUserId })
        if (!targetUserExists) {
            throw createError({ statusCode: 404, message: 'Пользователь не найден' })
        }

        const creatorId = String((enterprise as any).creatorId?._id || (enterprise as any).creatorId || '')
        const memberIndex = enterprise.members.findIndex(
            (m: any) => String(m.userId?._id || m.userId) === targetUserId
        )
        const existingRole = memberIndex > -1 ? String(enterprise.members[memberIndex].role || '') : ''

        // Защита от повышения привилегий: только Администратор может назначать или изменять роль Администратора
        if (effectiveRole !== 'Администратор') {
            if (targetRole === 'Администратор') {
                throw createError({ statusCode: 403, message: 'Роль «Администратор» может назначать только администратор' })
            }
            if (existingRole === 'Администратор' || (creatorId && targetUserId === creatorId)) {
                throw createError({ statusCode: 403, message: 'Недостаточно прав для изменения роли администратора' })
            }
        }

        // Создателя предприятия нельзя понизить в правах
        if (creatorId && targetUserId === creatorId && targetRole !== 'Администратор') {
            throw createError({ statusCode: 403, message: 'Нельзя понизить роль создателя предприятия' })
        }

        // Нельзя случайно лишить предприятие единственного администратора
        if (existingRole === 'Администратор' && targetRole !== 'Администратор' && targetUserId === callerId) {
            const otherAdmins = enterprise.members.filter(
                (m: any) => String(m.userId?._id || m.userId) !== targetUserId && m.role === 'Администратор'
            )
            if (otherAdmins.length === 0) {
                throw createError({ statusCode: 409, message: 'Нельзя снять роль последнего администратора предприятия' })
            }
        }

        if (memberIndex > -1) {
            enterprise.members[memberIndex].role = targetRole
        } else {
            enterprise.members.push({
                userId: new mongoose.Types.ObjectId(targetUserId),
                role: targetRole,
                joinedAt: new Date()
            })
        }

        // Глобальную роль User.role НЕ трогаем — роли предприятия строго изолированы внутри этого предприятия!
        await enterprise.save()

        publishAccessChange(String(enterprise._id), targetUserId)

        return { success: true, message: memberIndex > -1 ? 'Роль сотрудника обновлена' : 'Сотрудник успешно добавлен' }
    }

    // DELETE: отзыв доступа сотрудника к предприятию
    if (method === 'DELETE') {
        const { enterprise, effectiveRole } = await checkEnterpriseAccess(event, enterpriseId, {
            requiredPermission: PERMISSIONS.ACCESS_MANAGE
        })

        const body = (await readBody(event)) || {}
        const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : ''

        if (!targetUserId || !Types.ObjectId.isValid(targetUserId)) {
            throw createError({ statusCode: 400, message: 'Передан некорректный userId' })
        }

        const creatorId = String((enterprise as any).creatorId?._id || (enterprise as any).creatorId || '')
        if (creatorId && targetUserId === creatorId) {
            throw createError({ statusCode: 403, message: 'Нельзя отозвать доступ у создателя предприятия' })
        }

        const existing = enterprise.members.find((m: any) => String(m.userId?._id || m.userId) === targetUserId)
        if (!existing) {
            throw createError({ statusCode: 404, message: 'Участник не найден в предприятии' })
        }

        if (existing.role === 'Администратор' && effectiveRole !== 'Администратор') {
            throw createError({ statusCode: 403, message: 'Отозвать доступ у администратора может только администратор' })
        }

        if (existing.role === 'Администратор') {
            const otherAdmins = enterprise.members.filter(
                (m: any) => String(m.userId?._id || m.userId) !== targetUserId && m.role === 'Администратор'
            )
            if (otherAdmins.length === 0) {
                throw createError({ statusCode: 409, message: 'Нельзя удалить последнего администратора предприятия' })
            }
        }

        enterprise.members = enterprise.members.filter(
            (m: any) => String(m.userId?._id || m.userId) !== targetUserId
        )

        await enterprise.save()

        publishAccessChange(String(enterprise._id), targetUserId)

        return { success: true, message: 'Доступ сотрудника отозван' }
    }

    throw createError({ statusCode: 405, message: `Метод ${method} не поддерживается` })
})
