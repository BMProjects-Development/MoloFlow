import { createHash, timingSafeEqual } from 'node:crypto'
import { defineEventHandler, getRouterParam, getQuery, getHeader, createError } from 'h3'
import { Types } from 'mongoose'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import Enterprise from '~~/server/models/enterprise.model'

const SLUG_RE = /^[a-z0-9_-]{1,64}$/i

function timingSafeKeyEqual(a: string, b: string): boolean {
    const ha = createHash('sha256').update(a, 'utf8').digest()
    const hb = createHash('sha256').update(b, 'utf8').digest()
    return timingSafeEqual(ha, hb)
}

export default defineEventHandler(async (event) => {
    const masterKey = String(process.env.DEV_API_KEY || '').trim()
    if (!masterKey || masterKey.length < 16) {
        throw createError({
            statusCode: 503,
            message: 'Интеграционный API экспорта отключён (DEV_API_KEY не задан или слишком короткий)'
        })
    }

    const slug = String(getRouterParam(event, 'slug') || '').trim()
    const query = getQuery(event)

    const enterpriseId = String(query.enterpriseId || getHeader(event, 'x-enterprise-id') || '').trim()
    const apiKey = String(getHeader(event, 'x-api-key') || query.apiKey || '').trim()

    if (!apiKey || !timingSafeKeyEqual(apiKey, masterKey)) {
        throw createError({ statusCode: 401, message: 'Неверный API ключ разработчика' })
    }

    if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId) || !SLUG_RE.test(slug)) {
        throw createError({ statusCode: 400, message: 'Требуется корректный enterpriseId и slug справочника' })
    }

    const enterprise: any = await Enterprise.findById(enterpriseId).select('_id').lean()
    if (!enterprise) {
        throw createError({ statusCode: 404, message: 'Предприятие не найдено' })
    }

    const code = String(query.code || query.id || '').trim()
    const filter: Record<string, any> = {
        enterpriseId,
        directorySlug: slug
    }
    if (code) {
        filter.code = code
    }

    const { DirectoryItem } = tenantModels(enterpriseId)
    const rawItems = await DirectoryItem.find(filter)
        .sort({ createdAt: -1 })
        .lean()

    const data = rawItems.map((item: any) => ({
        id: item._id,
        code: item.code,
        title: item.title,
        description: item.description,
        ...(item.attributes || {}),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt
    }))

    return {
        success: true,
        count: data.length,
        data
    }
})
