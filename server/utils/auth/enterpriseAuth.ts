import { H3Event, createError } from 'h3'
import { Types } from 'mongoose'
import { Enterprise, type IEnterpriseMember } from '~~/server/models/enterprise.model'
import { User } from '~~/server/models/user.model'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'
import { ROLE_DEFAULT_PERMISSIONS, type PermissionKey, type UserRole } from '~/types/permissions'

export interface AccessCheckOptions {
    allowedRoles?: Array<IEnterpriseMember['role']>
    requiredPermission?: PermissionKey
    skipCache?: boolean
}

export interface ResolvedEnterpriseContext {
    enterprise: any
    currentMember: IEnterpriseMember
    effectiveRole: UserRole
    user: any
    userId: string
}

const OID_RE = /^[a-f0-9]{24}$/i

export async function checkEnterpriseAccess(
    event: H3Event,
    enterpriseId: string,
    options?: AccessCheckOptions | Array<IEnterpriseMember['role']>
): Promise<ResolvedEnterpriseContext> {
    let allowedRoles: Array<IEnterpriseMember['role']> | undefined
    let requiredPermission: PermissionKey | undefined
    let skipCache = false

    if (Array.isArray(options)) {
        allowedRoles = options
    } else if (options) {
        allowedRoles = options.allowedRoles
        requiredPermission = options.requiredPermission
        skipCache = options.skipCache === true
    }

    const cacheKey = `_entAccess_${enterpriseId}`
    let resolved: ResolvedEnterpriseContext | undefined = skipCache ? undefined : (event.context as any)?.[cacheKey]

    if (!resolved) {
        const identity = await requireSessionIdentity(event)
        if (!Types.ObjectId.isValid(identity.userId)) {
            throw createError({ statusCode: 401, message: 'Требуется авторизация', data: { code: 'SESSION_INVALID' } })
        }
        const userId = identity.userId

        if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId)) {
            throw createError({ statusCode: 400, message: 'Некорректный ID предприятия' })
        }

        const [enterprise, user] = await Promise.all([
            Enterprise.findById(enterpriseId),
            User.findById(userId).select('_id name phone email role twoFactorEnabled').lean()
        ])
        if (!user) {
            throw createError({ statusCode: 401, message: 'Пользователь не найден', data: { code: 'SESSION_INVALID' } })
        }
        if (!enterprise) {
            throw createError({ statusCode: 404, message: 'Предприятие не найдено' })
        }

        const isCreator = String((enterprise as any).creatorId?._id || (enterprise as any).creatorId || '') === String(userId)
        const rawDirector = String((enterprise as any).director || '')
        const isDirector = OID_RE.test(rawDirector) && rawDirector === String(user._id)
        const isSystemAdmin = user.role === 'Администратор'

        let member = enterprise.members?.find(
            (m: any) => String(m.userId?._id || m.userId) === String(userId)
        )

        if (isCreator && (!member || member.role !== 'Администратор')) {
            if (member) {
                await Enterprise.updateOne(
                    { _id: enterprise._id, 'members.userId': new Types.ObjectId(userId) },
                    { $set: { 'members.$.role': 'Администратор' } }
                )
                member = { ...member, role: 'Администратор' } as any
            } else {
                await Enterprise.updateOne(
                    { _id: enterprise._id, members: { $not: { $elemMatch: { userId: new Types.ObjectId(userId) } } } },
                    { $push: { members: { userId: new Types.ObjectId(userId), role: 'Администратор', joinedAt: new Date() } } }
                )
                member = { userId: new Types.ObjectId(userId), role: 'Администратор', joinedAt: new Date() } as any
            }
        }

        if (!member && !isCreator && !isDirector && !isSystemAdmin) {
            throw createError({ statusCode: 403, message: 'У вас нет доступа к данному предприятию' })
        }

        let memberRole: UserRole = (member?.role as UserRole) || 'Сотрудник'
        if (isCreator || isDirector || isSystemAdmin) {
            memberRole = 'Администратор'
        }

        const currentMember: IEnterpriseMember = member || {
            userId: new Types.ObjectId(userId),
            role: memberRole as any,
            joinedAt: new Date()
        }

        resolved = { enterprise, currentMember, effectiveRole: memberRole, user, userId: String(userId) }
        ;(event.context as any)[cacheKey] = resolved
    }

    if (resolved.effectiveRole !== 'Администратор') {
        const userPermissions: PermissionKey[] = ROLE_DEFAULT_PERMISSIONS[resolved.effectiveRole] || []

        if (requiredPermission && !userPermissions.includes(requiredPermission)) {
            throw createError({
                statusCode: 403,
                message: `Недостаточно прав для выполнения действия. Требуется разрешение: ${requiredPermission}`
            })
        }

        if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(resolved.effectiveRole as any)) {
            throw createError({
                statusCode: 403,
                message: `Недостаточно прав. Требуется роль: ${allowedRoles.join(', ')}`
            })
        }
    }

    return resolved
}
