import { defineEventHandler, getRouterParam, createError } from 'h3'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { resolveActor, toHttpError } from '~~/server/utils/moloDb/access'

const isOid = (v: string) => /^[a-f0-9]{24}$/i.test(v)

export default defineEventHandler(async (event) => {
    try {
        const enterpriseId = getRouterParam(event, 'id') || getRouterParam(event, 'enterpriseId')
        const pluginId = getRouterParam(event, 'pluginId')
        if (!enterpriseId || !pluginId) {
            throw createError({ statusCode: 400, message: 'ID предприятия или плагина не указан' })
        }

        await resolveActor(event, enterpriseId, 'schema')

        const { Plugin } = tenantModels(enterpriseId)
        const lookup: any = isOid(pluginId)
            ? { $or: [{ _id: pluginId }, { name: pluginId }], isActive: { $ne: false } }
            : { name: pluginId, isActive: { $ne: false } }

        const existing = await Plugin.findOne(lookup)
        if (!existing) {
            throw createError({ statusCode: 404, message: 'Плагин не найден' })
        }

        // Мягкое удаление (isActive: false)
        await Plugin.findByIdAndUpdate(existing._id, { $set: { isActive: false } })

        return { success: true }
    } catch (e) {
        throw toHttpError(e)
    }
})
