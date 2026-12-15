// server/api/menu/index.get.ts
// Меню всегда возвращается из базы данных предприятия (molo_ent_<id>, коллекция menus).
// При указании enterpriseId проверяется доступ текущего пользователя к предприятию.
import { defineEventHandler, getQuery, createError } from 'h3'
import { Types } from 'mongoose'
import { DEFAULT_MENU_TREE, syncTenantMenu } from '~~/server/utils/seeds/defaultMenuSeed'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { isMongoConnected, isMongoConnectivityError } from '~~/server/utils/db/mongoHealth'

function deduplicateMenuGroups(groups: any[]): any[] {
    const map = new Map<string, any>()
    for (const g of groups) {
        const key = String(g.id || g.placeName || g.title || g._id)
        if (!map.has(key)) {
            map.set(key, { ...g })
        } else {
            const existing = map.get(key)
            const existingItems = Array.isArray(existing.items) ? existing.items : []
            const seenItems = new Set(existingItems.map((it: any) => String(it.id || it.placeName || it.title)))
            for (const item of (g.items || [])) {
                const itemKey = String(item.id || item.placeName || item.title)
                if (!seenItems.has(itemKey)) {
                    existingItems.push(item)
                    seenItems.add(itemKey)
                }
            }
            existing.items = existingItems
        }
    }
    return Array.from(map.values())
}

export default defineEventHandler(async (event) => {
    const query = getQuery(event)
    const enterpriseId = String(query.enterpriseId || '').trim()
    const forceRequested = query.force === 'true' || query.force === '1'

    if (enterpriseId) {
        if (!Types.ObjectId.isValid(enterpriseId)) {
            throw createError({ statusCode: 400, message: 'Некорректный enterpriseId' })
        }
        if (!isMongoConnected()) {
            throw createError({ statusCode: 503, message: 'MongoDB недоступна в офлайн-режиме' })
        }

        // Проверяем, что пользователь — участник данного предприятия
        const { effectiveRole } = await checkEnterpriseAccess(event, enterpriseId)
        const allowForce = forceRequested && (effectiveRole === 'Администратор' || effectiveRole === 'Управляющий')

        try {
            await syncTenantMenu(enterpriseId, allowForce)
            const { Menu } = tenantModels(enterpriseId)
            const tenantGroups = await Menu
                .find({ isActive: { $ne: false } })
                .sort({ order: 1 })
                .lean()

            if (tenantGroups && tenantGroups.length > 0) {
                return { groups: deduplicateMenuGroups(tenantGroups) }
            }
        } catch (e: any) {
            if (e?.statusCode) throw e
            console.warn('[api/menu] Ошибка чтения меню предприятия:', e)
            if (isMongoConnectivityError(e)) {
                throw createError({ statusCode: 503, message: 'База данных меню временно недоступна' })
            }
        }
    }

    return { groups: deduplicateMenuGroups(DEFAULT_MENU_TREE) }
})
