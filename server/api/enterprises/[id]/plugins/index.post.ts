import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { ensureCompanyDb } from '~~/server/utils/tenant/enterpriseDb'
import { resolveActor, toHttpError } from '~~/server/utils/moloDb/access'

export default defineEventHandler(async (event) => {
    try {
        const enterpriseId = getRouterParam(event, 'id') || getRouterParam(event, 'enterpriseId')
        if (!enterpriseId) {
            throw createError({ statusCode: 400, message: 'ID предприятия не указан' })
        }

        // Создавать плагины могут только администратор, управляющий или разработчик с правом MODULES_DEV
        const actor = await resolveActor(event, enterpriseId, 'schema')
        await ensureCompanyDb(enterpriseId)

        const body = (await readBody(event)) || {}
        const name = String(body.name || '').trim()
        const title = String(body.title || name).trim()

        if (!name) {
            throw createError({ statusCode: 400, message: 'Уникальное имя плагина обязательно' })
        }

        const { Plugin } = tenantModels(enterpriseId)
        const clientId = typeof body._id === 'string' && /^[a-f0-9]{24}$/i.test(body._id) ? body._id.toLowerCase() : null
        if (clientId) {
            const existingById = await Plugin.findById(clientId).lean()
            if (existingById) return { success: true, plugin: existingById }
        }

        const existing = await Plugin.findOne({ name, isActive: { $ne: false } })
        if (existing) {
            throw createError({ statusCode: 409, message: `Плагин с именем "${name}" уже существует` })
        }

        const plugin = await Plugin.create({
            ...(clientId ? { _id: clientId } : {}),
            enterpriseId,
            name,
            title,
            description: body.description || '',
            sticker: body.sticker || 'puzzle',
            targetWindow: body.targetWindow || 'directory',
            slot: body.slot || 'top-bar',
            anchorComponent: body.anchorComponent || 'header-actions',
            format: body.format || 'vue',
            code: body.code || '',
            files: Array.isArray(body.files) ? body.files : [],
            dependencies: body.dependencies || {},
            devDependencies: body.devDependencies || {},
            isEnabled: body.isEnabled !== undefined ? !!body.isEnabled : true,
            isActive: true,
            version: body.version || 1,
            config: body.config || {},
            createdBy: { _id: actor.id || 'system', name: actor.name || 'User', role: actor.role || '' }
        })

        return { success: true, plugin }
    } catch (e) {
        throw toHttpError(e)
    }
})
