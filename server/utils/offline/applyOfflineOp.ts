import { createError, type H3Event } from 'h3'
import { Types } from 'mongoose'
import { Enterprise } from '~~/server/models/enterprise.model'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'
import { findModule, isOid, removeModule, saveModule, toClientModule, updateModule } from '~~/server/utils/modules/modules'
import { resolveActor, type ResolvedActor } from '~~/server/utils/moloDb/access'
import { normalizeDatabaseDef } from '~~/server/utils/moloDb/schema'
import { invalidateDefCache, purgeRecords, runDbOp } from '~~/server/utils/moloDb/store'
import { runModulesOp } from '~~/server/utils/moloDb/systemModules'
import { runPluginsOp, toClientPlugin } from '~~/server/utils/moloDb/systemPlugins'
import { COMPANY_DB, getSelfProfile, writeSelfProfile } from '~~/server/utils/tenant/enterpriseDb'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { validateDependencies } from '~~/server/utils/python/pythonEnv'
import {
    assertContentSize,
    contentSize,
    createSnapshot,
    decodeData,
    encodeData,
    extractSearchText,
    httpError,
    maybeAutoSnapshot,
    parseName,
    parseObjectId,
    parseType,
    resolveFolderId,
    serializeDocument,
    serializeFolder,
    serializeVersion
} from '~~/server/utils/workspace/workspace'

export interface OfflineSyncOp {
    opId: string
    kind: string
    db?: string
    col?: string
    targetId?: string
    query?: Record<string, any>
    body?: any
}

const optionalOid = (v: unknown): string | null =>
    typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) ? v.toLowerCase() : null

async function applyFolderPatch(enterpriseId: string, idRaw: string, body: Record<string, any>) {
    const id = parseObjectId(idRaw, 'folderId')
    const { WorkspaceFolder } = tenantModels(enterpriseId)
    const folder: any = await WorkspaceFolder.findOne({ _id: id })
    if (!folder) throw httpError(404, 'Папка не найдена')

    if ('name' in body) folder.name = parseName(body.name)
    if ('parentId' in body) {
        const parentId = await resolveFolderId(enterpriseId, body.parentId)
        if (parentId) {
            if (parentId === id) throw httpError(400, 'Нельзя переместить папку саму в себя')
            const all: any[] = await WorkspaceFolder.find().select('_id parentId').lean()
            const parentOf = new Map(all.map((f) => [String(f._id), f.parentId ? String(f.parentId) : null]))
            const seen = new Set<string>()
            let cursor: string | null = parentId
            while (cursor) {
                if (cursor === id) throw httpError(400, 'Нельзя переместить папку внутрь её собственной подпапки')
                if (seen.has(cursor)) break
                seen.add(cursor)
                cursor = parentOf.get(cursor) ?? null
            }
        }
        folder.set('parentId', parentId)
    }

    folder.updatedAt = new Date()
    await folder.save()
    return serializeFolder(folder)
}

async function applyFolderDelete(enterpriseId: string, idRaw: string, cascade = false) {
    const id = parseObjectId(idRaw, 'folderId')
    const { WorkspaceFolder, WorkspaceDocument, WorkspaceDocumentVersion } = tenantModels(enterpriseId)
    const folder: any = await WorkspaceFolder.findOne({ _id: id }).lean()
    if (!folder) return { ok: true, alreadyDeleted: true }

    if (!cascade) {
        const parentId = folder.parentId ?? null
        await WorkspaceFolder.updateMany({ parentId: id }, { $set: { parentId, updatedAt: new Date() } })
        await WorkspaceDocument.updateMany({ folderId: id }, { $set: { folderId: parentId } })
        await WorkspaceFolder.deleteOne({ _id: id })
        return { ok: true, movedTo: parentId ? String(parentId) : null }
    }

    const all: any[] = await WorkspaceFolder.find().select('_id parentId').lean()
    const children = new Map<string, string[]>()
    for (const f of all) {
        const key = f.parentId ? String(f.parentId) : ''
        children.set(key, [...(children.get(key) ?? []), String(f._id)])
    }
    const folderIds: string[] = [id]
    for (let i = 0; i < folderIds.length; i++) folderIds.push(...(children.get(folderIds[i]!) ?? []))

    const docs: any[] = await WorkspaceDocument.find({ folderId: { $in: folderIds } }).select('_id').lean()
    const documentIds = docs.map((d) => d._id)

    await WorkspaceDocumentVersion.deleteMany({ documentId: { $in: documentIds } })
    await WorkspaceDocument.deleteMany({ _id: { $in: documentIds } })
    await WorkspaceFolder.deleteMany({ _id: { $in: folderIds } })
    return { ok: true, deletedFolderIds: folderIds, deletedDocumentIds: documentIds.map(String) }
}

async function applyDocPatch(enterpriseId: string, idRaw: string, body: Record<string, any>) {
    const id = parseObjectId(idRaw, 'documentId')
    const { WorkspaceDocument } = tenantModels(enterpriseId)

    const hasName = 'name' in body
    const hasFolder = 'folderId' in body
    const hasData = 'data' in body
    if (!hasName && !hasFolder && !hasData) throw httpError(400, 'Нечего обновлять')

    const query = WorkspaceDocument.findOne({ _id: id })
    if (!hasData) query.select('-content')
    const doc: any = await query.lean()
    if (!doc) throw httpError(404, 'Документ не найден')

    const set: Record<string, any> = {}
    if (hasName) {
        const name = parseName(body.name)
        if (name !== doc.name) {
            set.name = name
            set.nameLower = name.toLowerCase()
        }
    }
    if (hasFolder) {
        const folderId = await resolveFolderId(enterpriseId, body.folderId)
        if (String(doc.folderId ?? '') !== String(folderId ?? '')) set.folderId = folderId
    }
    if (hasData) {
        const content = encodeData(doc.type, body.data)
        assertContentSize(content)
        if (content !== doc.content) {
            await maybeAutoSnapshot({ _id: doc._id, enterpriseId, content: doc.content })
            set.content = content
            set.searchText = extractSearchText(doc.type, content)
            set.size = contentSize(content)
        }
    }

    if (Object.keys(set).length) {
        set.updatedAt = new Date()
        await WorkspaceDocument.updateOne({ _id: id }, { $set: set })
    }

    const fresh = await WorkspaceDocument.findOne({ _id: id }).select('-content').lean()
    if (!fresh) throw httpError(404, 'Документ не найден')
    return serializeDocument(fresh)
}

export async function applyOfflineOp(
    event: H3Event,
    enterpriseId: string,
    actor: ResolvedActor,
    op: OfflineSyncOp
): Promise<any> {
    const body = (op.body && typeof op.body === 'object' ? op.body : {}) as Record<string, any>

    switch (op.kind) {
        case 'moloDb:op': {
            const db = String(op.db || '').trim()
            const col = String(op.col || '').trim()
            if (!db || !col) throw createError({ statusCode: 400, message: 'Не указаны база или коллекция' })

            const def: any = await tenantModels(enterpriseId).MoloDatabase.findOne({ name: db }).select('collections').lean()
            const colDef = (def?.collections || []).find((c: any) => c.name === col)
            const payload: Record<string, any> = { ...body, _idempotent: true }

            if (colDef?.system === 'dynamicModules') {
                if (actor.kind === 'module') {
                    throw createError({ statusCode: 403, message: 'Серверный код модуля не управляет модулями предприятия' })
                }
                return { success: true, ...(await runModulesOp(event, enterpriseId, payload)) }
            }
            if (colDef?.system === 'plugins' || (db === 'company' && col === 'plugins')) {
                if (actor.kind === 'module' && ['insert', 'insertMany', 'update', 'delete'].includes(String(payload.op || ''))) {
                    throw createError({ statusCode: 403, message: 'Серверный код модуля не управляет плагинами предприятия' })
                }
                return { success: true, ...(await runPluginsOp(event, enterpriseId, payload)) }
            }
            return { success: true, ...(await runDbOp({ enterpriseId, db, col, actor }, payload)) }
        }

        case 'moloDb:createDb': {
            const schemaActor = await resolveActor(event, enterpriseId, 'schema')
            const def = normalizeDatabaseDef(body)
            const { MoloDatabase } = tenantModels(enterpriseId)
            if (await MoloDatabase.exists({ name: def.name })) {
                return { success: true, database: def, deduplicated: true }
            }
            await MoloDatabase.create({ enterpriseId, ...def, createdBy: { _id: schemaActor.id, name: schemaActor.name || '' } })
            invalidateDefCache(enterpriseId, def.name)
            return { success: true, database: def }
        }

        case 'moloDb:updateDb': {
            await resolveActor(event, enterpriseId, 'schema')
            const dbName = String(op.db || body.name || '').trim()
            if (!dbName) throw createError({ statusCode: 400, message: 'Не указана база' })
            const def = normalizeDatabaseDef({ ...body, name: dbName })
            const { MoloDatabase, DirectoryDefinition, DirectoryItem } = tenantModels(enterpriseId)
            const existing: any = await MoloDatabase.findOne({ name: dbName }).lean()
            if (!existing) throw createError({ statusCode: 404, message: `База «${dbName}» не найдена` })

            if (dbName === 'company') {
                const systemModules = (existing.collections || []).find((c: any) => c.name === 'modules')
                if (systemModules && !def.collections.some((c: any) => c.name === 'modules')) {
                    def.collections.push(systemModules)
                }
            }

            const keep = new Set(def.collections.map((c) => c.name))
            const removed = (existing.collections || []).map((c: any) => c.name).filter((n: string) => !keep.has(n))
            if (removed.length && body.confirmDelete !== true) {
                throw createError({
                    statusCode: 409,
                    message: `Будут удалены коллекции вместе с данными: ${removed.join(', ')}. Подтвердите удаление.`
                })
            }

            await MoloDatabase.updateOne(
                { name: dbName },
                { $set: { title: def.title, description: def.description, collections: def.collections, updatedAt: new Date() } }
            )
            if (removed.length) {
                await purgeRecords(enterpriseId, dbName, removed)
                if (dbName === 'directories') {
                    for (const slug of removed) {
                        const cleanSlug = slug.replace(/^dir_/, '')
                        await DirectoryDefinition.deleteOne({ slug: cleanSlug })
                        await DirectoryItem.deleteMany({ enterpriseId, directorySlug: cleanSlug })
                    }
                }
            }
            invalidateDefCache(enterpriseId, dbName)
            return { success: true, database: def, removed }
        }

        case 'moloDb:deleteDb': {
            await resolveActor(event, enterpriseId, 'schema')
            const dbName = String(op.db || op.targetId || '').trim()
            if (!dbName) throw createError({ statusCode: 400, message: 'Не указана база' })
            if (dbName === COMPANY_DB) throw createError({ statusCode: 403, message: 'Системную базу «company» нельзя удалить' })
            const { MoloDatabase } = tenantModels(enterpriseId)
            if (!(await MoloDatabase.exists({ name: dbName }))) {
                return { success: true, alreadyDeleted: true }
            }
            const deletedRecords = await purgeRecords(enterpriseId, dbName)
            await MoloDatabase.deleteOne({ name: dbName })
            invalidateDefCache(enterpriseId, dbName)
            return { success: true, deletedRecords }
        }

        case 'workspace:folder:create': {
            const { WorkspaceFolder } = tenantModels(enterpriseId)
            const clientId = optionalOid(body._id ?? body.id ?? op.targetId)
            if (clientId) {
                const existing: any = await WorkspaceFolder.findById(clientId).lean()
                if (existing) return serializeFolder(existing)
            }
            const name = parseName(body.name)
            const parentId = await resolveFolderId(enterpriseId, body.parentId)
            const now = new Date()
            const folder = await WorkspaceFolder.create({
                ...(clientId ? { _id: new Types.ObjectId(clientId) } : {}),
                enterpriseId,
                name,
                parentId,
                createdAt: now,
                updatedAt: now
            })
            return serializeFolder(folder)
        }

        case 'workspace:folder:patch': {
            return applyFolderPatch(enterpriseId, String(op.targetId || body.id || ''), body)
        }

        case 'workspace:folder:delete': {
            return applyFolderDelete(enterpriseId, String(op.targetId || body.id || ''), op.query?.cascade === 'true' || body.cascade === true)
        }

        case 'workspace:doc:create': {
            const { WorkspaceDocument } = tenantModels(enterpriseId)
            const clientId = optionalOid(body._id ?? body.id ?? op.targetId)
            if (clientId) {
                const existing: any = await WorkspaceDocument.findById(clientId).select('-content').lean()
                if (existing) return serializeDocument(existing)
            }
            const type = parseType(body.type)
            const name = body.name ? parseName(body.name) : (type === 'excel' ? 'Новая таблица' : 'Новый документ')
            const folderId = await resolveFolderId(enterpriseId, body.folderId)
            const content = encodeData(type, body.data)
            assertContentSize(content)

            const now = new Date()
            const doc = await WorkspaceDocument.create({
                ...(clientId ? { _id: new Types.ObjectId(clientId) } : {}),
                enterpriseId,
                folderId,
                name,
                nameLower: name.toLowerCase(),
                type,
                content,
                searchText: extractSearchText(type, content),
                size: contentSize(content),
                createdAt: now,
                updatedAt: now
            })
            return serializeDocument(doc)
        }

        case 'workspace:doc:patch': {
            return applyDocPatch(enterpriseId, String(op.targetId || body.id || ''), body)
        }

        case 'workspace:doc:delete': {
            const id = parseObjectId(String(op.targetId || body.id || ''), 'documentId')
            const { WorkspaceDocument, WorkspaceDocumentVersion } = tenantModels(enterpriseId)
            await WorkspaceDocument.deleteOne({ _id: id })
            await WorkspaceDocumentVersion.deleteMany({ documentId: id })
            return { ok: true }
        }

        case 'workspace:version:create': {
            const docId = parseObjectId(String(op.targetId || body.documentId || ''), 'documentId')
            const { WorkspaceDocument } = tenantModels(enterpriseId)
            const doc: any = await WorkspaceDocument.findOne({ _id: docId }).select('_id content').lean()
            if (!doc) throw httpError(404, 'Документ не найден')
            const comment = typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : 'Ручное сохранение'
            const version = await createSnapshot({ _id: doc._id, enterpriseId, content: doc.content }, comment, body._id ?? body.id)
            return serializeVersion(version)
        }

        case 'workspace:version:restore': {
            const docId = parseObjectId(String(op.targetId || body.documentId || ''), 'documentId')
            const versionId = parseObjectId(String(body.versionId || ''), 'versionId')
            const { WorkspaceDocument, WorkspaceDocumentVersion } = tenantModels(enterpriseId)
            const doc: any = await WorkspaceDocument.findOne({ _id: docId }).lean()
            if (!doc) throw httpError(404, 'Документ не найден')
            const version: any = await WorkspaceDocumentVersion.findOne({ _id: versionId, documentId: docId }).lean()
            if (!version) throw httpError(404, 'Версия не найдена')

            if (doc.content !== version.content) {
                await createSnapshot({ _id: doc._id, enterpriseId, content: doc.content }, 'Перед восстановлением')
            }
            await WorkspaceDocument.updateOne(
                { _id: docId },
                {
                    $set: {
                        content: version.content,
                        searchText: extractSearchText(doc.type, version.content),
                        size: contentSize(version.content),
                        updatedAt: new Date()
                    }
                }
            )
            const fresh: any = await WorkspaceDocument.findOne({ _id: docId }).select('-content').lean()
            return { ...serializeDocument(fresh), data: decodeData(doc.type, version.content) }
        }

        case 'module:create': {
            const schemaActor = await resolveActor(event, enterpriseId, 'schema')
            const doc = await saveModule(event, enterpriseId, schemaActor, body)
            return { success: true, module: toClientModule(doc) }
        }

        case 'module:update': {
            await resolveActor(event, enterpriseId, 'schema')
            const key = String(op.targetId || body._id || body.fileName || '')
            const current: any = await findModule(enterpriseId, key)
            if (!current) throw createError({ statusCode: 404, message: 'Модуль не найден' })
            const doc = await updateModule(event, enterpriseId, String(current._id), body)
            return { success: true, module: toClientModule(doc) }
        }

        case 'module:delete': {
            const key = String(op.targetId || '')
            const current: any = await findModule(enterpriseId, key)
            if (!current) return { success: true, alreadyDeleted: true }
            const { fileName } = await removeModule(event, enterpriseId, String(current._id))
            return { success: true, message: `Модуль «${fileName}» удалён` }
        }

        case 'module:files': {
            await resolveActor(event, enterpriseId, 'schema')
            const key = String(op.targetId || '')
            const current: any = await findModule(enterpriseId, key)
            if (!current) throw createError({ statusCode: 404, message: 'Модуль не найден' })
            const { action, file, oldPath } = body
            let files: any[] = Array.isArray(current.files) ? [...current.files] : []
            const now = new Date().toISOString()

            if (action === 'add') {
                if (!file?.path) throw createError({ statusCode: 400, message: 'Укажите путь файла' })
                files.push({ ...file, createdAt: now, updatedAt: now })
            } else if (action === 'update') {
                if (!file?.path) throw createError({ statusCode: 400, message: 'Укажите путь файла' })
                let idx = oldPath ? files.findIndex((f) => f.path === oldPath) : -1
                if (idx === -1) idx = files.findIndex((f) => f.path === file.path)
                if (idx === -1) files.push({ ...file, createdAt: now, updatedAt: now })
                else files[idx] = { ...files[idx], ...file, updatedAt: now }
            } else if (action === 'delete') {
                if (!file?.path) throw createError({ statusCode: 400, message: 'Укажите путь файла' })
                files = files.filter((f) => f.path !== file.path)
            } else {
                throw createError({ statusCode: 400, message: 'Неизвестное действие' })
            }
            const saved: any = await updateModule(event, enterpriseId, String(current._id), { files })
            return { success: true, files: saved.files }
        }

        case 'module:deps': {
            await resolveActor(event, enterpriseId, 'schema')
            const key = String(op.targetId || '')
            const current: any = await findModule(enterpriseId, key)
            if (!current) throw createError({ statusCode: 404, message: 'Модуль не найден' })
            const { action, packageName, version } = body
            const packageType = body.packageType === 'devDependencies' ? 'devDependencies' : 'dependencies'
            if (action === 'add' && current.format === 'py' && packageName) {
                validateDependencies({ [String(packageName)]: String(version || 'latest') })
            }
            const deps = { ...(current.dependencies || {}) }
            const devDeps = { ...(current.devDependencies || {}) }
            const target = packageType === 'devDependencies' ? devDeps : deps
            if (action === 'add') {
                if (!packageName) throw createError({ statusCode: 400, message: 'Имя зависимости обязательно' })
                target[packageName] = version || 'latest'
            } else if (action === 'remove') {
                delete target[packageName]
            } else {
                throw createError({ statusCode: 400, message: 'Неизвестное действие' })
            }
            await updateModule(event, enterpriseId, String(current._id), { dependencies: deps, devDependencies: devDeps })
            return { success: true, [packageType]: target }
        }

        case 'plugin:create': {
            const res = await runPluginsOp(event, enterpriseId, { op: 'insert', doc: body, _idempotent: true })
            return { success: true, plugin: res.item }
        }

        case 'plugin:update': {
            const id = String(op.targetId || body._id || body.name || '')
            const res = await runPluginsOp(event, enterpriseId, { op: 'update', id, patch: body })
            return { success: true, plugin: res.item }
        }

        case 'plugin:delete': {
            const id = String(op.targetId || '')
            if (!id) return { success: true, alreadyDeleted: true }
            await runPluginsOp(event, enterpriseId, { op: 'delete', id })
            return { success: true }
        }

        case 'menu:post': {
            await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])
            const { Menu } = tenantModels(enterpriseId)
            const { action, groupId, ...data } = body

            if (action === 'createGroup') {
                const placeName = String(data.placeName || data.id || `group_${Date.now()}`).trim()
                const existing = await Menu.findOne({ $or: [{ id: placeName }, { placeName }] }).lean()
                if (existing) return existing
                return await Menu.create({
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
            }

            if (action === 'addItem') {
                const groupQuery = Types.ObjectId.isValid(String(groupId))
                    ? { $or: [{ _id: new Types.ObjectId(String(groupId)) }, { id: String(groupId) }, { placeName: String(groupId) }] }
                    : { $or: [{ id: String(groupId) }, { placeName: String(groupId) }] }
                const group: any = await Menu.findOne(groupQuery)
                if (!group) throw createError({ statusCode: 404, message: 'Группа меню не найдена' })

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
                    const addToParent = (items: any[]): any[] =>
                        items.map((item) => {
                            if (item.id === data.parentId || item.placeName === data.parentId) {
                                return { ...item, items: item.items ? [...item.items, newItem] : [newItem] }
                            }
                            if (item.items) return { ...item, items: addToParent(item.items) }
                            return item
                        })
                    group.items = addToParent(group.items || [])
                } else {
                    group.items = [...(group.items || []), newItem]
                }

                await Menu.updateOne({ _id: group._id }, { $set: { items: group.items, updatedAt: new Date() } })
                return newItem
            }

            throw createError({ statusCode: 400, message: 'Неверное действие меню' })
        }

        case 'menu:module': {
            await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])
            const { groupId, parentId, module: mod } = body
            if (!groupId || !mod) throw createError({ statusCode: 400, message: 'Не переданы groupId или module' })
            const { Menu } = tenantModels(enterpriseId)

            const groupQuery: any = Types.ObjectId.isValid(String(groupId))
                ? { $or: [{ _id: new Types.ObjectId(String(groupId)) }, { id: String(groupId) }, { placeName: String(groupId) }] }
                : { $or: [{ id: String(groupId) }, { placeName: String(groupId) }] }
            const group: any = await Menu.findOne(groupQuery)
            if (!group) throw createError({ statusCode: 404, message: `Группа меню "${groupId}" не найдена` })

            const newMenuItem = {
                id: mod.fileName || `module_${mod._id}`,
                placeName: mod.fileName,
                title: mod.name,
                format: mod.format || 'vue',
                isModule: true,
                moduleId: String(mod._id),
                isActive: true,
                requiredRole: mod.requiredRole || [],
                items: []
            }

            const items = group.items || []
            if (parentId) {
                const insertIntoChildren = (list: any[]): boolean => {
                    for (const item of list) {
                        if (String(item.id) === String(parentId) || String(item._id) === String(parentId) || item.placeName === String(parentId)) {
                            item.items = item.items || []
                            item.items.push(newMenuItem)
                            return true
                        }
                        if (item.items && insertIntoChildren(item.items)) return true
                    }
                    return false
                }
                if (!insertIntoChildren(items)) items.push(newMenuItem)
            } else {
                items.push(newMenuItem)
            }

            await Menu.updateOne({ _id: group._id }, { $set: { items, updatedAt: new Date() } })
            return { success: true, item: newMenuItem }
        }

        case 'menu:delete': {
            await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])
            const id = String(op.targetId || '')
            const { Menu } = tenantModels(enterpriseId)
            let deleted = false
            if (Types.ObjectId.isValid(id)) {
                const res = await Menu.findByIdAndDelete(id)
                if (res) deleted = true
            }
            if (!deleted) {
                const res = await Menu.findOneAndDelete({ id })
                if (res) deleted = true
            }
            if (!deleted) {
                await Menu.updateMany({}, { $pull: { items: { $or: [{ id }, { placeName: id }] } } as any })
            }
            return { success: true }
        }

        case 'profile:put': {
            await checkEnterpriseAccess(event, enterpriseId, ['Администратор'])
            const ALLOWED = ['enterpriseName', 'ownershipForm', 'inn', 'kpp', 'ogrn', 'legalAddress', 'actualAddress', 'phone', 'email', 'director', 'okved'] as const
            const existing = await Enterprise.findById(enterpriseId).select('-keypass').lean()
            if (!existing) throw createError({ statusCode: 404, message: 'Предприятие не найдено' })
            const patch: Record<string, any> = {}
            for (const key of ALLOWED) {
                if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = String(body[key] ?? '').trim()
            }
            if (Array.isArray(body.customRequisites)) patch.customRequisites = body.customRequisites
            await writeSelfProfile(enterpriseId, { ...patch, isSelfCompany: true })
            const registryPatch: Record<string, any> = {}
            for (const key of ALLOWED) if (Object.prototype.hasOwnProperty.call(patch, key)) registryPatch[key] = patch[key]
            if (Object.keys(registryPatch).length) await Enterprise.updateOne({ _id: enterpriseId }, { $set: registryPatch })
            const current = await getSelfProfile(enterpriseId)
            return { success: true, profile: { ...existing, ...(current || {}), _id: String(enterpriseId) } }
        }

        default:
            throw createError({ statusCode: 400, message: `Неизвестный тип операции синхронизации: ${op.kind}` })
    }
}
