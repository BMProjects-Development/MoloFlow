// server/utils/moloDb/systemPlugins.ts
// Коллекция «plugins» в MoloDB Studio — это плагины предприятия.
// Хранятся в базе предприятия (molo_ent_<id>, коллекция plugins) под моделью Plugin.
// Изменение/создание/удаление плагинов требует прав уровня schema (Администратор / Управляющий / MODULES_DEV).
import { createError, type H3Event } from 'h3'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { resolveActor } from '~~/server/utils/moloDb/access'

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const clamp = (v: any, def: number, min: number, max: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : def
}
const bad = (message: string, statusCode = 400) => createError({ statusCode, message })
const isOid = (v: any): boolean => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)

const ALLOWED_FILTER_KEYS = new Set(['_id', 'name', 'title', 'targetWindow', 'slot', 'format', 'isEnabled', 'isActive'])
const ALLOWED_PATCH_KEYS = [
    'title', 'description', 'sticker', 'targetWindow', 'slot', 'anchorComponent',
    'format', 'code', 'files', 'dependencies', 'devDependencies', 'isEnabled', 'version', 'config'
] as const

function sanitizePluginFilter(raw: any): Record<string, any> {
    const out: Record<string, any> = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    for (const [k, v] of Object.entries(raw)) {
        if (!ALLOWED_FILTER_KEYS.has(k)) continue
        if (v !== null && typeof v === 'object') continue // запрещаем $-операторы / NoSQL-инъекции
        if (k === '_id' && !isOid(v)) continue
        out[k] = v
    }
    return out
}

function sanitizePluginPatch(raw: any): Record<string, any> {
    const out: Record<string, any> = { updatedAt: new Date() }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
    for (const k of ALLOWED_PATCH_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(raw, k)) continue
        if (k === 'isEnabled') out[k] = Boolean(raw[k])
        else if (k === 'files') out[k] = Array.isArray(raw[k]) ? raw[k] : []
        else if (k === 'version') out[k] = Number(raw[k]) || 1
        else out[k] = raw[k]
    }
    return out
}

export function toClientPlugin(doc: any) {
    if (!doc) return null
    return {
        _id: String(doc._id),
        enterpriseId: doc.enterpriseId,
        name: doc.name,
        title: doc.title || doc.name,
        description: doc.description || '',
        sticker: doc.sticker || 'puzzle',
        targetWindow: doc.targetWindow || 'directory',
        slot: doc.slot || 'top-bar',
        anchorComponent: doc.anchorComponent || 'header-actions',
        format: doc.format || 'vue',
        code: doc.code || '',
        files: doc.files || [],
        dependencies: doc.dependencies || {},
        devDependencies: doc.devDependencies || {},
        isEnabled: doc.isEnabled !== false,
        isActive: doc.isActive !== false,
        version: doc.version || 1,
        config: doc.config || {},
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt
    }
}

export async function runPluginsOp(event: H3Event | null, enterpriseId: string, body: any): Promise<any> {
    const op = body?.op
    const { Plugin } = tenantModels(enterpriseId)

    const requireSchemaWrite = async () => {
        if (!event) {
            throw bad('Управление плагинами из песочницы модулей запрещено', 403)
        }
        return await resolveActor(event, enterpriseId, 'schema')
    }

    switch (op) {
        case 'find': {
            const limit = clamp(body.limit, 50, 1, 500)
            const skip = clamp(body.skip, 0, 0, 100_000)
            const filter: Record<string, any> = { isActive: { $ne: false }, ...sanitizePluginFilter(body.filter) }
            const q = typeof body.search === 'string' ? body.search.trim().slice(0, 100) : ''
            if (q) {
                const rx = { $regex: esc(q), $options: 'i' }
                filter.$or = [{ name: rx }, { title: rx }, { description: rx }]
            }
            const [docs, total] = await Promise.all([
                Plugin.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
                Plugin.countDocuments(filter)
            ])
            return { items: docs.map((d: any) => toClientPlugin(d)), total, limit, skip }
        }

        case 'findOne':
        case 'get': {
            const id = body.id ?? body.filter?._id
            const filter = isOid(id)
                ? { _id: id, isActive: { $ne: false } }
                : (id ? { name: String(id), isActive: { $ne: false } } : { isActive: { $ne: false }, ...sanitizePluginFilter(body.filter) })
            const doc: any = await Plugin.findOne(filter).lean()
            return { item: doc ? toClientPlugin(doc) : null }
        }

        case 'count': {
            const filter = { isActive: { $ne: false }, ...sanitizePluginFilter(body.filter) }
            return { count: await Plugin.countDocuments(filter) }
        }

        case 'insert': {
            const actor = await requireSchemaWrite()
            const data = body.doc || body.data || body.item || {}
            const clientId = isOid(data._id) ? String(data._id) : null
            if (clientId && body._idempotent) {
                const existing: any = await Plugin.findById(clientId).lean()
                if (existing) return { inserted: 0, item: toClientPlugin(existing) }
            }
            const name = String(data.name || data.title || `plugin_${Date.now()}`)
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9_-]/g, '_')

            const doc = await Plugin.create({
                ...(clientId ? { _id: clientId } : {}),
                enterpriseId,
                name,
                title: data.title || name,
                description: data.description || '',
                sticker: data.sticker || 'puzzle',
                targetWindow: data.targetWindow || 'directory',
                slot: data.slot || 'top-bar',
                anchorComponent: data.anchorComponent || 'header-actions',
                format: data.format || 'vue',
                code: data.code || '',
                files: Array.isArray(data.files) ? data.files : [],
                dependencies: data.dependencies || {},
                devDependencies: data.devDependencies || {},
                isEnabled: data.isEnabled !== false,
                isActive: true,
                version: data.version || 1,
                config: data.config || {},
                createdBy: { _id: actor.id || 'system', name: actor.name || 'User', role: actor.role || '' }
            })
            return { inserted: 1, item: toClientPlugin(doc) }
        }

        case 'update': {
            await requireSchemaWrite()
            const id = body.id ?? body.filter?._id
            const patch = sanitizePluginPatch(body.patch || body.data || body.doc || {})
            let doc: any
            if (isOid(id)) {
                doc = await Plugin.findOneAndUpdate({ _id: id, isActive: { $ne: false } }, { $set: patch }, { new: true })
            } else if (typeof id === 'string' && id.trim()) {
                doc = await Plugin.findOneAndUpdate({ name: id.trim(), isActive: { $ne: false } }, { $set: patch }, { new: true })
            } else {
                throw bad('Для изменения плагина укажите id или name')
            }
            return { matched: doc ? 1 : 0, modified: doc ? 1 : 0, item: toClientPlugin(doc) }
        }

        case 'delete': {
            await requireSchemaWrite()
            const id = body.id ?? body.filter?._id
            if (isOid(id)) {
                await Plugin.findByIdAndUpdate(id, { $set: { isActive: false } })
            } else if (typeof id === 'string' && id.trim()) {
                await Plugin.findOneAndUpdate({ name: id.trim() }, { $set: { isActive: false } })
            } else {
                throw bad('Для удаления плагина укажите id')
            }
            return { deleted: 1 }
        }

        default:
            throw bad(`Операция «${op}» для плагинов не поддерживается`)
    }
}
