// server/api/menu/index.post.ts
// Добавление групп и элементов меню строго внутри базы данных предприятия (molo_ent_<id>).
// Требует роль Администратора или Управляющего данного предприятия.
import { defineEventHandler, readBody, getQuery, getHeader, createError } from 'h3'
import { Types } from 'mongoose'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'

export default defineEventHandler(async (event) => {
    const body = (await readBody(event)) || {}
    const query = getQuery(event)
    const enterpriseId = String(body.enterpriseId || query.enterpriseId || getHeader(event, 'x-enterprise-id') || '').trim()

    if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId)) {
        throw createError({ statusCode: 400, message: 'Некорректный enterpriseId для управления меню предприятия' })
    }

    await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])

    const { Menu } = tenantModels(enterpriseId)
    const { action, groupId, ...data } = body

    if (action === 'createGroup') {
        const placeName = String(data.placeName || data.id || `group_${Date.now()}`).trim()
        const newGroup = await Menu.create({
            enterpriseId,
            id: placeName,
            title: String(data.title || placeName).trim(),
            placeName,
            requiredRole: data.requiredRole || ['Управляющий'],
            order: Number(data.order || 0),
            isActive: true,
            type: data.type || 'menu',
            items: []
        })

        return newGroup
    }

    if (action === 'addItem') {
        const groupQuery = Types.ObjectId.isValid(String(groupId))
            ? { $or: [{ _id: new Types.ObjectId(String(groupId)) }, { id: String(groupId) }, { placeName: String(groupId) }] }
            : { $or: [{ id: String(groupId) }, { placeName: String(groupId) }] }

        const group: any = await Menu.findOne(groupQuery)
        if (!group) {
            throw createError({ statusCode: 404, message: 'Группа меню не найдена' })
        }

        const itemPlaceName = String(data.placeName || data.id || `item_${Date.now()}`).trim()
        const newItem = {
            id: itemPlaceName,
            title: String(data.title || itemPlaceName).trim(),
            placeName: itemPlaceName,
            type: data.type || 'item',
            requiredRole: data.requiredRole || ['Управляющий'],
            isActive: true,
            componentName: data.componentName,
            componentPath: data.componentPath,
            items: []
        }

        if (data.parentId) {
            const addToParent = (items: any[]): any[] => {
                return items.map((item) => {
                    if (item.id === data.parentId || item.placeName === data.parentId) {
                        return {
                            ...item,
                            items: item.items ? [...item.items, newItem] : [newItem]
                        }
                    }
                    if (item.items) {
                        return { ...item, items: addToParent(item.items) }
                    }
                    return item
                })
            }

            group.items = addToParent(group.items || [])
        } else {
            group.items = [...(group.items || []), newItem]
        }

        await Menu.updateOne(
            { _id: group._id },
            { $set: { items: group.items, updatedAt: new Date() } }
        )

        return newItem
    }

    throw createError({ statusCode: 400, message: 'Неверное действие (action)' })
})
