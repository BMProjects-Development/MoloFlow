import { cacheMoloDbRecords, runLocalDbOp } from './localMoloDb'
import { generateObjectId } from './objectId'
import { entPk, getOfflineDb, verPk } from './offlineDb'
import { isBrowserOffline, isOfflineError, toPlain } from './offlineDetector'
import { enqueueOfflineOp, getPendingTargetIds, hasPendingForMoloDbCol, hasPendingKindPrefix, hasPendingOutbox } from './outboxManager'
import {
    isSoftOfflineActive,
    markNetworkOffline,
    markNetworkOnline,
    refreshOutboxState,
    syncOutboxNow
} from './syncEngine'

export type RawFetchFn = <T = any>(request: string, options?: any) => Promise<T>

const READ_OPS = new Set(['find', 'findOne', 'get', 'count'])
const WRITE_OPS = new Set(['insert', 'insertMany', 'update', 'delete'])

function resolveUrlParts(request: string, options?: any): { pathname: string; query: Record<string, any> } {
    const rawUrl = String(request || '')
    let pathname = rawUrl
    const query: Record<string, any> = {}

    const qIdx = rawUrl.indexOf('?')
    if (qIdx >= 0) {
        pathname = rawUrl.slice(0, qIdx)
        const sp = new URLSearchParams(rawUrl.slice(qIdx + 1))
        sp.forEach((v, k) => {
            query[k] = v
        })
    }

    if (pathname.startsWith('http://') || pathname.startsWith('https://')) {
        try {
            const u = new URL(pathname)
            pathname = u.pathname
            u.searchParams.forEach((v, k) => {
                query[k] = v
            })
        } catch {
            // ignore
        }
    }

    const optQuery = options?.query || options?.params
    if (optQuery && typeof optQuery === 'object') {
        for (const [k, v] of Object.entries(optQuery)) {
            if (v !== undefined && v !== null) query[k] = v
        }
    }

    return { pathname, query }
}

function getEnterpriseIdFromCtx(pathname: string, query: Record<string, any>, body: any, headers: Record<string, string>): string {
    const m = pathname.match(/^\/api\/enterprises\/([a-f0-9]{24})(?:\/|$)/i)
    if (m?.[1]) return m[1]
    if (query.enterpriseId) return String(query.enterpriseId)
    if (body?.enterpriseId) return String(body.enterpriseId)
    if (headers['x-enterprise-id']) return String(headers['x-enterprise-id'])
    if (typeof localStorage !== 'undefined') {
        try {
            const raw = localStorage.getItem('currentEnterprise')
            if (raw) {
                const parsed = JSON.parse(raw)
                const id = parsed?._id || parsed?.id
                if (id) return String(id)
            }
        } catch {
            // ignore
        }
    }
    return ''
}

function shouldBypassOffline(request: string, pathname: string, options?: any): boolean {
    if (options?.__skipOffline) return true
    if (!pathname.startsWith('/api/')) return true
    if (
        (request.startsWith('http://') || request.startsWith('https://')) &&
        typeof window !== 'undefined' &&
        !request.startsWith(window.location.origin)
    ) {
        return true
    }

    const bypassPrefixes = [
        '/api/system/',
        '/api/users/login',
        '/api/users/2fa-login',
        '/api/users/me',
        '/api/users/logout',
        '/api/enterprises/login',
        '/api/npm/',
        '/api/pip/',
        '/api/execute/',
        '/api/workspace/api-proxy',
        '/api/embed-proxy',
        '/api/2fa/'
    ]
    if (bypassPrefixes.some((p) => pathname.startsWith(p))) return true
    if (pathname === '/api/users' || pathname === '/api/enterprises' || pathname === '/api/enterprises/') return true
    if (/^\/api\/enterprises\/[^/]+\/offline-sync$/.test(pathname)) return true
    if (/^\/api\/enterprises\/[^/]+\/sync$/.test(pathname)) return true
    if (/^\/api\/enterprises\/[^/]+\/export$/.test(pathname)) return true

    return false
}

function parseBody(rawBody: any): any {
    if (!rawBody) return {}
    if (typeof rawBody === 'string') {
        try {
            return JSON.parse(rawBody)
        } catch {
            return {}
        }
    }
    return toPlain(rawBody)
}

function estimateContentSize(type: string, data: any): number {
    if (typeof data === 'string') return data.length
    try {
        return JSON.stringify(data ?? {}).length
    } catch {
        return 0
    }
}

async function applyFolderDeleteLocal(enterpriseId: string, id: string, cascade = false) {
    const db = getOfflineDb()
    const pk = entPk(enterpriseId, id)
    const folder = await db.workspaceFolders.get(pk)
    if (!folder) return { ok: true }

    if (!cascade) {
        const parentId = folder.parentId ?? null
        const childFolders = await db.workspaceFolders.where('enterpriseId').equals(enterpriseId).toArray()
        for (const f of childFolders) {
            if (f.parentId === id) {
                await db.workspaceFolders.update(f.pk, { parentId, updatedAt: Date.now() })
            }
        }
        const childDocs = await db.workspaceDocuments.where('[enterpriseId+folderId]').equals([enterpriseId, id]).toArray()
        for (const d of childDocs) {
            await db.workspaceDocuments.update(d.pk, { folderId: parentId, updatedAt: Date.now() })
        }
        await db.workspaceFolders.delete(pk)
        return { ok: true, movedTo: parentId }
    }

    const allFolders = await db.workspaceFolders.where('enterpriseId').equals(enterpriseId).toArray()
    const children = new Map<string, string[]>()
    for (const f of allFolders) {
        const k = f.parentId || ''
        children.set(k, [...(children.get(k) || []), f.id])
    }
    const folderIds = [id]
    for (let i = 0; i < folderIds.length; i++) {
        folderIds.push(...(children.get(folderIds[i]!) || []))
    }
    const folderSet = new Set(folderIds)
    const docs = await db.workspaceDocuments.where('enterpriseId').equals(enterpriseId).toArray()
    const docIds = docs.filter((d) => d.folderId && folderSet.has(d.folderId)).map((d) => d.id)

    for (const fid of folderIds) {
        await db.workspaceFolders.delete(entPk(enterpriseId, fid))
    }
    for (const did of docIds) {
        await db.workspaceDocuments.delete(entPk(enterpriseId, did))
        await db.workspaceVersions.where('[enterpriseId+docId]').equals([enterpriseId, did]).delete()
    }
    return { ok: true, deletedFolderIds: folderIds, deletedDocumentIds: docIds }
}

async function applyMenuPostLocal(enterpriseId: string, body: Record<string, any>) {
    const db = getOfflineDb()
    const { action, groupId, ...data } = body

    if (action === 'createGroup') {
        const placeName = String(data.placeName || data.id || `group_${Date.now()}`).trim()
        const group = {
            _id: placeName,
            id: placeName,
            enterpriseId,
            title: String(data.title || placeName).trim(),
            placeName,
            requiredRole: data.requiredRole || ['Управляющий'],
            order: Number(data.order || 0),
            isActive: true,
            type: data.type || 'menu',
            items: []
        }
        await db.menuGroups.put({
            pk: entPk(enterpriseId, placeName),
            enterpriseId,
            id: placeName,
            order: group.order,
            doc: group,
            updatedAt: Date.now()
        })
        return group
    }

    if (action === 'addItem') {
        const all = await db.menuGroups.where('enterpriseId').equals(enterpriseId).toArray()
        const found = all.find(
            (g) => g.id === String(groupId) || g.doc?._id === String(groupId) || g.doc?.placeName === String(groupId)
        )
        if (!found) {
            throw Object.assign(new Error('Группа меню не найдена'), { statusCode: 404 })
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
        const doc = toPlain(found.doc)
        if (data.parentId) {
            const addToParent = (items: any[]): any[] =>
                items.map((item) => {
                    if (item.id === data.parentId || item.placeName === data.parentId) {
                        return { ...item, items: [...(item.items || []), newItem] }
                    }
                    if (item.items) return { ...item, items: addToParent(item.items) }
                    return item
                })
            doc.items = addToParent(doc.items || [])
        } else {
            doc.items = [...(doc.items || []), newItem]
        }
        await db.menuGroups.put({ ...found, doc, updatedAt: Date.now() })
        return newItem
    }

    return null
}

async function applyMenuModuleLocal(enterpriseId: string, body: Record<string, any>) {
    const db = getOfflineDb()
    const { groupId, parentId, module: mod } = body
    const all = await db.menuGroups.where('enterpriseId').equals(enterpriseId).toArray()
    const found = all.find(
        (g) => g.id === String(groupId) || g.doc?._id === String(groupId) || g.doc?.placeName === String(groupId)
    )
    if (!found) throw Object.assign(new Error(`Группа меню "${groupId}" не найдена`), { statusCode: 404 })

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
    const doc = toPlain(found.doc)
    const items = doc.items || []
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
    doc.items = items
    await db.menuGroups.put({ ...found, doc, updatedAt: Date.now() })
    return { success: true, item: newMenuItem }
}

async function applyMenuDeleteLocal(enterpriseId: string, id: string) {
    const db = getOfflineDb()
    const all = await db.menuGroups.where('enterpriseId').equals(enterpriseId).toArray()
    for (const g of all) {
        if (g.id === id || String(g.doc?._id) === id) {
            await db.menuGroups.delete(g.pk)
            return { success: true }
        }
        if (Array.isArray(g.doc?.items)) {
            const filtered = g.doc.items.filter((it: any) => String(it.id) !== id && String(it.placeName) !== id)
            if (filtered.length !== g.doc.items.length) {
                await db.menuGroups.put({ ...g, doc: { ...g.doc, items: filtered }, updatedAt: Date.now() })
            }
        }
    }
    return { success: true }
}

function buildModuleOfflineError(message: string, statusCode = 503) {
    return Object.assign(new Error(message), { statusCode, data: { message } })
}

export async function executeWithOfflineSupport<T = any>(
    request: string,
    options: any = {},
    rawFetch: RawFetchFn
): Promise<T> {
    const method = String(options?.method || 'GET').toUpperCase()
    const { pathname, query } = resolveUrlParts(request, options)
    if (shouldBypassOffline(request, pathname, options)) {
        return rawFetch<T>(request, options)
    }

    const body = parseBody(options?.body)
    const headers: Record<string, string> =
        options?.headers && typeof options.headers === 'object' && !(options.headers instanceof Headers)
            ? options.headers
            : {}
    const enterpriseId = getEnterpriseIdFromCtx(pathname, query, body, headers)
    if (!enterpriseId) {
        return rawFetch<T>(request, options)
    }

    const db = getOfflineDb()
    const isRead = method === 'GET'

    // Helper: run online request and distinguish offline vs real HTTP errors
    const tryNetwork = async (overrideOpts?: any): Promise<{ ok: true; data: T } | { ok: false; err: any }> => {
        if (isBrowserOffline() || isSoftOfflineActive()) {
            return { ok: false, err: new Error('Offline mode active') }
        }
        try {
            const data = await rawFetch<T>(request, overrideOpts || options)
            markNetworkOnline()
            return { ok: true, data }
        } catch (err: any) {
            if (isOfflineError(err)) {
                markNetworkOffline()
                return { ok: false, err }
            }
            throw err
        }
    }

    const queueAndSync = async (opInput: Parameters<typeof enqueueOfflineOp>[0]) => {
        await enqueueOfflineOp(opInput)
        await refreshOutboxState(enterpriseId)
        if (!isBrowserOffline() && !isSoftOfflineActive()) {
            void syncOutboxNow(enterpriseId)
        }
    }

    // =========================================================================
    // 1. MoloDB Data Operations: POST /api/enterprises/:id/moloDb/:db/:col
    // =========================================================================
    const moloDbOpMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/moloDb\/([^/]+)\/([^/]+)$/)
    if (moloDbOpMatch && method === 'POST') {
        const dbName = decodeURIComponent(moloDbOpMatch[2]!)
        const colName = decodeURIComponent(moloDbOpMatch[3]!)
        const op = body?.op

        if (READ_OPS.has(op)) {
            const hasColPending = await hasPendingForMoloDbCol(enterpriseId, dbName, colName)
            const net = await tryNetwork()
            if (net.ok) {
                const res: any = net.data
                const skipIds = hasColPending ? await getPendingTargetIds(enterpriseId) : new Set<string>()
                const isUnfilteredFullFind =
                    op === 'find' &&
                    !body?.search &&
                    (!body?.filter || Object.keys(body.filter).length === 0) &&
                    (!body?.skip || Number(body.skip) === 0) &&
                    !hasColPending
                if (op === 'find' && Array.isArray(res?.items)) {
                    await cacheMoloDbRecords(enterpriseId, dbName, colName, res.items, {
                        replaceCollection: isUnfilteredFullFind,
                        skipIds
                    })
                } else if ((op === 'findOne' || op === 'get') && res?.item) {
                    const id = String(res.item._id || res.item.id || '')
                    if (!skipIds.has(id)) {
                        await cacheMoloDbRecords(enterpriseId, dbName, colName, [res.item], { skipIds })
                    }
                }
                if (hasColPending) {
                    return (await runLocalDbOp(enterpriseId, dbName, colName, body)) as T
                }
                return res
            }
            return (await runLocalDbOp(enterpriseId, dbName, colName, body)) as T
        }

        if (WRITE_OPS.has(op)) {
            const preparedBody = toPlain(body)
            let targetId: string | undefined

            if (op === 'insert') {
                const doc = preparedBody.doc && typeof preparedBody.doc === 'object' ? preparedBody.doc : {}
                if (!doc._id) doc._id = generateObjectId()
                preparedBody.doc = doc
                targetId = String(doc._id)
            } else if (op === 'insertMany' && Array.isArray(preparedBody.docs)) {
                preparedBody.docs = preparedBody.docs.map((d: any) => ({
                    ...(d || {}),
                    _id: d?._id || generateObjectId()
                }))
            } else if (op === 'update' || op === 'delete') {
                if (preparedBody.id) targetId = String(preparedBody.id)
                else if (preparedBody.filter?._id) targetId = String(preparedBody.filter._id)
            }

            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const res: any = net.data
                    if (op === 'insert' && res?.item) {
                        await cacheMoloDbRecords(enterpriseId, dbName, colName, [res.item])
                    } else if (op === 'insertMany' && Array.isArray(res?.items)) {
                        await cacheMoloDbRecords(enterpriseId, dbName, colName, res.items)
                    } else if (op === 'update') {
                        if (res?.item) await cacheMoloDbRecords(enterpriseId, dbName, colName, [res.item])
                        else await runLocalDbOp(enterpriseId, dbName, colName, preparedBody)
                    } else if (op === 'delete') {
                        await runLocalDbOp(enterpriseId, dbName, colName, preparedBody)
                    }
                    return res
                }
            }

            const localResult = await runLocalDbOp(enterpriseId, dbName, colName, preparedBody)
            if (!targetId && localResult?.item?._id) targetId = String(localResult.item._id)

            const labelMap: Record<string, string> = {
                insert: `Добавление в ${dbName}.${colName}`,
                insertMany: `Пакетная вставка в ${dbName}.${colName}`,
                update: `Обновление в ${dbName}.${colName}`,
                delete: `Удаление из ${dbName}.${colName}`
            }
            await queueAndSync({
                enterpriseId,
                kind: 'moloDb:op',
                db: dbName,
                col: colName,
                targetId,
                body: preparedBody,
                label: labelMap[op] || `Операция ${dbName}.${colName}`
            })
            return { ...localResult, _offlineQueued: true } as T
        }
    }

    // =========================================================================
    // 2. MoloDB Admin Schemas: /api/enterprises/:id/moloDb[/db]
    // =========================================================================
    if (pathname === `/api/enterprises/${enterpriseId}/moloDb` && isRead) {
        const net = await tryNetwork()
        if (net.ok) {
            const res: any = net.data
            if (Array.isArray(res?.databases)) {
                const hasPending = await hasPendingOutbox(enterpriseId)
                if (!hasPending) {
                    await db.moloDbDefs.where('enterpriseId').equals(enterpriseId).delete()
                }
                for (const d of res.databases) {
                    await db.moloDbDefs.put({
                        key: entPk(enterpriseId, d.name),
                        enterpriseId,
                        name: d.name,
                        title: d.title || '',
                        description: d.description || '',
                        collections: toPlain(d.collections || []),
                        updatedAt: Date.now()
                    })
                }
                if (res.limits) {
                    await db.kvCache.put({
                        key: entPk(enterpriseId, 'moloDbLimits'),
                        enterpriseId,
                        value: toPlain(res.limits),
                        updatedAt: Date.now()
                    })
                }
            }
            return net.data
        }
        const defs = await db.moloDbDefs.where('enterpriseId').equals(enterpriseId).toArray()
        const limitsEntry = await db.kvCache.get(entPk(enterpriseId, 'moloDbLimits'))
        return {
            success: true,
            databases: defs
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((d) => ({
                    name: d.name,
                    title: d.title,
                    description: d.description,
                    collections: d.collections
                })),
            limits: limitsEntry?.value || {}
        } as T
    }

    if (pathname === `/api/enterprises/${enterpriseId}/moloDb` && method === 'POST') {
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                const res: any = net.data
                const def = res?.database || body
                if (def?.name) {
                    await db.moloDbDefs.put({
                        key: entPk(enterpriseId, def.name),
                        enterpriseId,
                        name: def.name,
                        title: def.title || '',
                        description: def.description || '',
                        collections: toPlain(def.collections || []),
                        updatedAt: Date.now()
                    })
                }
                return net.data
            }
        }
        const def = {
            name: String(body.name || '').trim(),
            title: String(body.title || ''),
            description: String(body.description || ''),
            collections: Array.isArray(body.collections) ? body.collections : []
        }
        await db.moloDbDefs.put({
            key: entPk(enterpriseId, def.name),
            enterpriseId,
            ...def,
            updatedAt: Date.now()
        })
        await queueAndSync({
            enterpriseId,
            kind: 'moloDb:createDb',
            db: def.name,
            targetId: def.name,
            body: def,
            label: `Создание базы «${def.title || def.name}»`
        })
        return { success: true, database: def, _offlineQueued: true } as T
    }

    const moloDbManageMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/moloDb\/([^/]+)$/)
    if (moloDbManageMatch && (method === 'PUT' || method === 'DELETE')) {
        const dbName = decodeURIComponent(moloDbManageMatch[2]!)
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                if (method === 'DELETE') {
                    await db.moloDbDefs.delete(entPk(enterpriseId, dbName))
                } else {
                    const def = (net.data as any)?.database || { ...body, name: dbName }
                    await db.moloDbDefs.put({
                        key: entPk(enterpriseId, dbName),
                        enterpriseId,
                        name: dbName,
                        title: def.title || '',
                        description: def.description || '',
                        collections: toPlain(def.collections || []),
                        updatedAt: Date.now()
                    })
                }
                return net.data
            }
        }

        if (method === 'PUT') {
            const nextDef = {
                name: dbName,
                title: body.title || '',
                description: body.description || '',
                collections: toPlain(body.collections || [])
            }
            await db.moloDbDefs.put({
                key: entPk(enterpriseId, dbName),
                enterpriseId,
                ...nextDef,
                updatedAt: Date.now()
            })
            await queueAndSync({
                enterpriseId,
                kind: 'moloDb:updateDb',
                db: dbName,
                targetId: dbName,
                body,
                label: `Изменение структуры базы «${dbName}»`
            })
            return { success: true, database: nextDef, _offlineQueued: true } as T
        } else {
            await db.moloDbDefs.delete(entPk(enterpriseId, dbName))
            await queueAndSync({
                enterpriseId,
                kind: 'moloDb:deleteDb',
                db: dbName,
                targetId: dbName,
                body: {},
                label: `Удаление базы «${dbName}»`
            })
            return { success: true, deletedRecords: 0, _offlineQueued: true } as T
        }
    }

    // =========================================================================
    // 3. Workspace Folders & Documents
    // =========================================================================
    if (pathname === '/api/workspace/folders') {
        if (method === 'GET') {
            const hasFolderPending = await hasPendingKindPrefix(enterpriseId, 'workspace:folder:')
            const net = await tryNetwork()
            if (net.ok) {
                const list = Array.isArray(net.data) ? net.data : []
                const dirtyIds = hasFolderPending ? await getPendingTargetIds(enterpriseId) : new Set<string>()
                if (!hasFolderPending) {
                    const incomingIds = new Set(list.map((f: any) => String(f.id)))
                    const existing = await db.workspaceFolders.where('enterpriseId').equals(enterpriseId).toArray()
                    for (const row of existing) {
                        if (!incomingIds.has(row.id)) await db.workspaceFolders.delete(row.pk)
                    }
                }
                for (const f of list) {
                    if (dirtyIds.has(String(f.id))) continue
                    await db.workspaceFolders.put({
                        pk: entPk(enterpriseId, String(f.id)),
                        enterpriseId,
                        id: String(f.id),
                        name: String(f.name),
                        parentId: f.parentId ? String(f.parentId) : null,
                        createdAt: Number(f.createdAt || Date.now()),
                        updatedAt: Number(f.updatedAt || Date.now())
                    })
                }
                if (!hasFolderPending) return net.data
            }
            const local = await db.workspaceFolders.where('enterpriseId').equals(enterpriseId).toArray()
            return local
                .sort((a, b) => a.createdAt - b.createdAt)
                .map(({ pk: _pk, enterpriseId: _e, ...rest }) => rest) as T
        }

        if (method === 'POST') {
            const id = String(body.id || body._id || generateObjectId())
            const preparedBody = { ...body, id }
            const now = Date.now()
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const f: any = net.data
                    await db.workspaceFolders.put({
                        pk: entPk(enterpriseId, String(f.id)),
                        enterpriseId,
                        id: String(f.id),
                        name: String(f.name),
                        parentId: f.parentId ? String(f.parentId) : null,
                        createdAt: Number(f.createdAt || now),
                        updatedAt: Number(f.updatedAt || now)
                    })
                    return net.data
                }
            }
            const folder = {
                id,
                name: String(preparedBody.name || 'Новая папка').trim(),
                parentId: preparedBody.parentId ? String(preparedBody.parentId) : null,
                createdAt: now,
                updatedAt: now
            }
            await db.workspaceFolders.put({ pk: entPk(enterpriseId, id), enterpriseId, ...folder })
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:folder:create',
                targetId: id,
                body: preparedBody,
                label: `Создание папки «${folder.name}»`
            })
            return folder as T
        }
    }

    const folderIdMatch = pathname.match(/^\/api\/workspace\/folders\/([^/]+)$/)
    if (folderIdMatch) {
        const id = decodeURIComponent(folderIdMatch[1]!)
        const pk = entPk(enterpriseId, id)

        if (method === 'PATCH') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    const f: any = net.data
                    await db.workspaceFolders.put({
                        pk,
                        enterpriseId,
                        id: String(f.id),
                        name: String(f.name),
                        parentId: f.parentId ? String(f.parentId) : null,
                        createdAt: Number(f.createdAt || Date.now()),
                        updatedAt: Number(f.updatedAt || Date.now())
                    })
                    return net.data
                }
            }
            const existing = await db.workspaceFolders.get(pk)
            const now = Date.now()
            const nextFolder = {
                id,
                name: 'name' in body ? String(body.name).trim() : (existing?.name || ''),
                parentId: 'parentId' in body ? (body.parentId ? String(body.parentId) : null) : (existing?.parentId ?? null),
                createdAt: existing?.createdAt || now,
                updatedAt: now
            }
            await db.workspaceFolders.put({ pk, enterpriseId, ...nextFolder })
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:folder:patch',
                targetId: id,
                body,
                label: `Обновление папки «${nextFolder.name}»`
            })
            return nextFolder as T
        }

        if (method === 'DELETE') {
            const cascade = query.cascade === 'true'
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    await applyFolderDeleteLocal(enterpriseId, id, cascade)
                    return net.data
                }
            }
            const res = await applyFolderDeleteLocal(enterpriseId, id, cascade)
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:folder:delete',
                targetId: id,
                query: { cascade: cascade ? 'true' : undefined },
                body: { cascade },
                label: 'Удаление папки пространства'
            })
            return res as T
        }
    }

    if (pathname === '/api/workspace/documents') {
        if (method === 'GET') {
            const hasDocPending = await hasPendingKindPrefix(enterpriseId, 'workspace:')
            const net = await tryNetwork()
            if (net.ok) {
                const list = Array.isArray(net.data) ? net.data : []
                const dirtyIds = hasDocPending ? await getPendingTargetIds(enterpriseId) : new Set<string>()
                if (!hasDocPending) {
                    const incomingIds = new Set(list.map((d: any) => String(d.id)))
                    const existing = await db.workspaceDocuments.where('enterpriseId').equals(enterpriseId).toArray()
                    for (const row of existing) {
                        if (!incomingIds.has(row.id)) await db.workspaceDocuments.delete(row.pk)
                    }
                }
                for (const meta of list) {
                    const docId = String(meta.id)
                    if (dirtyIds.has(docId)) continue
                    const existing = await db.workspaceDocuments.get(entPk(enterpriseId, docId))
                    const unchanged = existing && existing.hasContent && Number(existing.updatedAt) >= Number(meta.updatedAt)
                    await db.workspaceDocuments.put({
                        pk: entPk(enterpriseId, docId),
                        enterpriseId,
                        id: docId,
                        folderId: meta.folderId ? String(meta.folderId) : null,
                        name: String(meta.name),
                        type: meta.type,
                        size: Number(meta.size || 0),
                        data: unchanged ? existing!.data : (existing?.data ?? (meta.type === 'word' || meta.type === 'pdf' || meta.type === 'image' ? '' : {})),
                        hasContent: Boolean(unchanged),
                        createdAt: Number(meta.createdAt || Date.now()),
                        updatedAt: Number(meta.updatedAt || Date.now())
                    })
                }
                if (!hasDocPending) return net.data
            }

            const local = await db.workspaceDocuments.where('enterpriseId').equals(enterpriseId).toArray()
            const qText = typeof query.q === 'string' ? query.q.trim().toLowerCase() : ''
            return local
                .filter((d) => !qText || d.name.toLowerCase().includes(qText))
                .sort((a, b) => b.updatedAt - a.updatedAt)
                .map(({ id, folderId, name, type, size, createdAt, updatedAt }) => ({
                    id,
                    folderId,
                    name,
                    type,
                    size,
                    createdAt,
                    updatedAt
                })) as T
        }

        if (method === 'POST') {
            const id = String(body.id || body._id || generateObjectId())
            const preparedBody = { ...body, id }
            const now = Date.now()
            const type = preparedBody.type || 'excel'
            const name = String(preparedBody.name || (type === 'excel' ? 'Новая таблица' : 'Новый документ')).trim()
            const docData = preparedBody.data ?? (type === 'word' || type === 'pdf' || type === 'image' ? '' : {})
            const size = estimateContentSize(type, docData)

            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const meta: any = net.data
                    await db.workspaceDocuments.put({
                        pk: entPk(enterpriseId, String(meta.id)),
                        enterpriseId,
                        id: String(meta.id),
                        folderId: meta.folderId ? String(meta.folderId) : null,
                        name: String(meta.name),
                        type: meta.type,
                        size: Number(meta.size ?? size),
                        data: toPlain(docData),
                        hasContent: true,
                        createdAt: Number(meta.createdAt || now),
                        updatedAt: Number(meta.updatedAt || now)
                    })
                    return net.data
                }
            }

            const localMeta = {
                id,
                folderId: preparedBody.folderId ? String(preparedBody.folderId) : null,
                name,
                type,
                size,
                createdAt: now,
                updatedAt: now
            }
            await db.workspaceDocuments.put({
                pk: entPk(enterpriseId, id),
                enterpriseId,
                ...localMeta,
                data: toPlain(docData),
                hasContent: true
            })
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:doc:create',
                targetId: id,
                body: preparedBody,
                label: `Создание документа «${name}»`
            })
            return { ...localMeta, _offlineQueued: true } as T
        }
    }

    const docIdMatch = pathname.match(/^\/api\/workspace\/documents\/([^/]+)$/)
    if (docIdMatch) {
        const docId = decodeURIComponent(docIdMatch[1]!)
        const pk = entPk(enterpriseId, docId)

        if (method === 'GET') {
            const dirtyIds = await getPendingTargetIds(enterpriseId)
            const local = await db.workspaceDocuments.get(pk)
            if (dirtyIds.has(docId) && local?.hasContent) {
                return {
                    id: local.id,
                    folderId: local.folderId,
                    name: local.name,
                    type: local.type,
                    size: local.size,
                    createdAt: local.createdAt,
                    updatedAt: local.updatedAt,
                    data: local.data
                } as T
            }

            const net = await tryNetwork()
            if (net.ok) {
                const full: any = net.data
                if (full?.id) {
                    await db.workspaceDocuments.put({
                        pk,
                        enterpriseId,
                        id: String(full.id),
                        folderId: full.folderId ? String(full.folderId) : null,
                        name: String(full.name),
                        type: full.type,
                        size: Number(full.size || 0),
                        data: toPlain(full.data),
                        hasContent: true,
                        createdAt: Number(full.createdAt || Date.now()),
                        updatedAt: Number(full.updatedAt || Date.now())
                    })
                }
                return net.data
            }

            if (local?.hasContent) {
                return {
                    id: local.id,
                    folderId: local.folderId,
                    name: local.name,
                    type: local.type,
                    size: local.size,
                    createdAt: local.createdAt,
                    updatedAt: local.updatedAt,
                    data: local.data
                } as T
            }
            throw buildModuleOfflineError('Содержимое документа не кэшировано для работы без интернета')
        }

        if (method === 'PATCH') {
            const existing = await db.workspaceDocuments.get(pk)
            const now = Date.now()
            const nextName = 'name' in body ? String(body.name).trim() : (existing?.name || 'Документ')
            const nextFolderId = 'folderId' in body ? (body.folderId ? String(body.folderId) : null) : (existing?.folderId ?? null)
            const nextData = 'data' in body ? toPlain(body.data) : existing?.data
            const nextSize = 'data' in body ? estimateContentSize(existing?.type || 'excel', nextData) : (existing?.size || 0)

            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    const meta: any = net.data
                    await db.workspaceDocuments.put({
                        pk,
                        enterpriseId,
                        id: docId,
                        folderId: meta?.folderId !== undefined ? (meta.folderId ? String(meta.folderId) : null) : nextFolderId,
                        name: meta?.name || nextName,
                        type: meta?.type || existing?.type || 'excel',
                        size: Number(meta?.size ?? nextSize),
                        data: nextData,
                        hasContent: 'data' in body || Boolean(existing?.hasContent),
                        createdAt: Number(meta?.createdAt || existing?.createdAt || now),
                        updatedAt: Number(meta?.updatedAt || now)
                    })
                    return net.data
                }
            }

            await db.workspaceDocuments.put({
                pk,
                enterpriseId,
                id: docId,
                folderId: nextFolderId,
                name: nextName,
                type: existing?.type || 'excel',
                size: nextSize,
                data: nextData,
                hasContent: 'data' in body || Boolean(existing?.hasContent),
                createdAt: existing?.createdAt || now,
                updatedAt: now
            })
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:doc:patch',
                targetId: docId,
                body,
                label: `Сохранение документа «${nextName}»`
            })
            return {
                id: docId,
                folderId: nextFolderId,
                name: nextName,
                type: existing?.type || 'excel',
                size: nextSize,
                createdAt: existing?.createdAt || now,
                updatedAt: now,
                _offlineQueued: true
            } as T
        }

        if (method === 'DELETE') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    await db.workspaceDocuments.delete(pk)
                    await db.workspaceVersions.where('[enterpriseId+docId]').equals([enterpriseId, docId]).delete()
                    return net.data
                }
            }
            const existing = await db.workspaceDocuments.get(pk)
            await db.workspaceDocuments.delete(pk)
            await db.workspaceVersions.where('[enterpriseId+docId]').equals([enterpriseId, docId]).delete()
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:doc:delete',
                targetId: docId,
                body: {},
                label: `Удаление документа «${existing?.name || docId}»`
            })
            return { ok: true, _offlineQueued: true } as T
        }
    }

    // Workspace versions
    const docVersionsMatch = pathname.match(/^\/api\/workspace\/documents\/([^/]+)\/versions$/)
    if (docVersionsMatch) {
        const docId = decodeURIComponent(docVersionsMatch[1]!)
        if (method === 'GET') {
            const net = await tryNetwork()
            if (net.ok) {
                const list = Array.isArray(net.data) ? net.data : []
                for (const v of list) {
                    const existing = await db.workspaceVersions.get(verPk(enterpriseId, docId, String(v.id)))
                    await db.workspaceVersions.put({
                        pk: verPk(enterpriseId, docId, String(v.id)),
                        enterpriseId,
                        docId,
                        id: String(v.id),
                        createdAt: Number(v.createdAt || Date.now()),
                        comment: String(v.comment || ''),
                        size: Number(v.size || 0),
                        data: existing?.data
                    })
                }
                return net.data
            }
            const local = await db.workspaceVersions.where('[enterpriseId+docId]').equals([enterpriseId, docId]).toArray()
            return local
                .sort((a, b) => b.createdAt - a.createdAt)
                .map(({ id, createdAt, comment, size }) => ({ id, createdAt, comment, size })) as T
        }

        if (method === 'POST') {
            const versionId = String(body.id || body._id || generateObjectId())
            const preparedBody = { ...body, id: versionId }
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const v: any = net.data
                    const doc = await db.workspaceDocuments.get(entPk(enterpriseId, docId))
                    await db.workspaceVersions.put({
                        pk: verPk(enterpriseId, docId, String(v.id)),
                        enterpriseId,
                        docId,
                        id: String(v.id),
                        createdAt: Number(v.createdAt || Date.now()),
                        comment: String(v.comment || ''),
                        size: Number(v.size || doc?.size || 0),
                        data: doc?.data
                    })
                    return net.data
                }
            }
            const doc = await db.workspaceDocuments.get(entPk(enterpriseId, docId))
            const now = Date.now()
            const ver = {
                id: versionId,
                createdAt: now,
                comment: String(preparedBody.comment || 'Локальный снимок'),
                size: doc?.size || 0
            }
            await db.workspaceVersions.put({
                pk: verPk(enterpriseId, docId, versionId),
                enterpriseId,
                docId,
                ...ver,
                data: doc?.data
            })
            await queueAndSync({
                enterpriseId,
                kind: 'workspace:version:create',
                targetId: docId,
                body: preparedBody,
                label: `Снимок версии документа`
            })
            return ver as T
        }
    }

    const docRestoreMatch = pathname.match(/^\/api\/workspace\/documents\/([^/]+)\/versions\/([^/]+)\/restore$/)
    if (docRestoreMatch && method === 'POST') {
        const docId = decodeURIComponent(docRestoreMatch[1]!)
        const versionId = decodeURIComponent(docRestoreMatch[2]!)
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                const full: any = net.data
                if (full?.id) {
                    await db.workspaceDocuments.put({
                        pk: entPk(enterpriseId, docId),
                        enterpriseId,
                        id: docId,
                        folderId: full.folderId ? String(full.folderId) : null,
                        name: String(full.name),
                        type: full.type,
                        size: Number(full.size || 0),
                        data: toPlain(full.data),
                        hasContent: true,
                        createdAt: Number(full.createdAt || Date.now()),
                        updatedAt: Number(full.updatedAt || Date.now())
                    })
                }
                return net.data
            }
        }
        const ver = await db.workspaceVersions.get(verPk(enterpriseId, docId, versionId))
        const doc = await db.workspaceDocuments.get(entPk(enterpriseId, docId))
        if (!ver || ver.data === undefined || !doc) {
            throw buildModuleOfflineError('Невозможно восстановить эту версию без интернета')
        }
        const now = Date.now()
        const restored = {
            ...doc,
            data: toPlain(ver.data),
            size: ver.size,
            updatedAt: now,
            hasContent: true
        }
        await db.workspaceDocuments.put(restored)
        await queueAndSync({
            enterpriseId,
            kind: 'workspace:version:restore',
            targetId: docId,
            body: { versionId },
            label: 'Откат версии документа'
        })
        return {
            id: restored.id,
            folderId: restored.folderId,
            name: restored.name,
            type: restored.type,
            size: restored.size,
            createdAt: restored.createdAt,
            updatedAt: restored.updatedAt,
            data: restored.data
        } as T
    }

    // =========================================================================
    // 4. Dynamic Modules
    // =========================================================================
    if (pathname === `/api/enterprises/${enterpriseId}/dynamicModules`) {
        if (method === 'GET') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            const net = await tryNetwork()
            if (net.ok) {
                const mods: any[] = Array.isArray((net.data as any)?.modules) ? (net.data as any).modules : []
                const dirtyIds = hasPending ? await getPendingTargetIds(enterpriseId) : new Set<string>()
                for (const m of mods) {
                    const id = String(m._id || m.moduleId)
                    if (dirtyIds.has(id)) continue
                    const existing = await db.dynamicModules.get(entPk(enterpriseId, id))
                    await db.dynamicModules.put({
                        pk: entPk(enterpriseId, id),
                        enterpriseId,
                        _id: id,
                        fileName: String(m.fileName || ''),
                        doc: { ...(existing?.doc || {}), ...toPlain(m), _id: id },
                        hasFullContent: typeof m.code === 'string' || Boolean(existing?.hasFullContent),
                        updatedAt: Date.now()
                    })
                }
                if (!hasPending) return net.data
            }
            const local = await db.dynamicModules.where('enterpriseId').equals(enterpriseId).toArray()
            return {
                success: true,
                modules: local
                    .map((r) => r.doc)
                    .filter((d) => d && d.isActive !== false)
                    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
            } as T
        }

        if (method === 'POST') {
            const modId = String(body._id || generateObjectId())
            const preparedBody = { ...body, _id: modId }
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const m = (net.data as any)?.module
                    if (m?._id) {
                        await db.dynamicModules.put({
                            pk: entPk(enterpriseId, String(m._id)),
                            enterpriseId,
                            _id: String(m._id),
                            fileName: String(m.fileName || ''),
                            doc: toPlain(m),
                            hasFullContent: true,
                            updatedAt: Date.now()
                        })
                    }
                    return net.data
                }
            }
            const modDoc = {
                ...preparedBody,
                _id: modId,
                moduleId: modId,
                isActive: true,
                version: 1,
                files: Array.isArray(preparedBody.files) ? preparedBody.files : [],
                dependencies: preparedBody.dependencies || {},
                devDependencies: preparedBody.devDependencies || {},
                updatedAt: new Date().toISOString()
            }
            await db.dynamicModules.put({
                pk: entPk(enterpriseId, modId),
                enterpriseId,
                _id: modId,
                fileName: String(modDoc.fileName || ''),
                doc: modDoc,
                hasFullContent: true,
                updatedAt: Date.now()
            })
            await queueAndSync({
                enterpriseId,
                kind: 'module:create',
                targetId: modId,
                body: preparedBody,
                label: `Создание модуля «${modDoc.name || modDoc.fileName}»`
            })
            return { success: true, module: modDoc, _offlineQueued: true } as T
        }
    }

    const moduleItemMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/dynamicModules\/([^/]+)$/)
    if (moduleItemMatch) {
        const key = decodeURIComponent(moduleItemMatch[2]!)
        const findLocalModule = async () => {
            const all = await db.dynamicModules.where('enterpriseId').equals(enterpriseId).toArray()
            return all.find((r) => r._id === key || r.fileName === key) || null
        }

        if (method === 'GET') {
            const dirtyIds = await getPendingTargetIds(enterpriseId)
            const local = await findLocalModule()
            if (local && dirtyIds.has(local._id) && local.hasFullContent) {
                return { success: true, module: local.doc } as T
            }
            const net = await tryNetwork()
            if (net.ok) {
                const m = (net.data as any)?.module
                if (m?._id) {
                    await db.dynamicModules.put({
                        pk: entPk(enterpriseId, String(m._id)),
                        enterpriseId,
                        _id: String(m._id),
                        fileName: String(m.fileName || ''),
                        doc: toPlain(m),
                        hasFullContent: true,
                        updatedAt: Date.now()
                    })
                }
                return net.data
            }
            if (local?.hasFullContent) {
                return { success: true, module: local.doc } as T
            }
            throw buildModuleOfflineError('Код модуля не кэширован для работы без интернета')
        }

        if (method === 'PUT') {
            const existing = await findLocalModule()
            const resolvedId = existing?._id || key
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    const m = (net.data as any)?.module
                    if (m?._id) {
                        await db.dynamicModules.put({
                            pk: entPk(enterpriseId, String(m._id)),
                            enterpriseId,
                            _id: String(m._id),
                            fileName: String(m.fileName || ''),
                            doc: toPlain(m),
                            hasFullContent: true,
                            updatedAt: Date.now()
                        })
                    }
                    return net.data
                }
            }
            const updatedDoc = {
                ...(existing?.doc || {}),
                ...body,
                _id: resolvedId,
                moduleId: resolvedId,
                version: Number(existing?.doc?.version || 1) + 1,
                updatedAt: new Date().toISOString()
            }
            await db.dynamicModules.put({
                pk: entPk(enterpriseId, resolvedId),
                enterpriseId,
                _id: resolvedId,
                fileName: String(updatedDoc.fileName || existing?.fileName || ''),
                doc: updatedDoc,
                hasFullContent: true,
                updatedAt: Date.now()
            })
            await queueAndSync({
                enterpriseId,
                kind: 'module:update',
                targetId: resolvedId,
                body,
                label: `Сохранение модуля «${updatedDoc.name || resolvedId}»`
            })
            return { success: true, module: updatedDoc, _offlineQueued: true } as T
        }

        if (method === 'DELETE') {
            const existing = await findLocalModule()
            const resolvedId = existing?._id || key
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) {
                    if (existing) await db.dynamicModules.delete(existing.pk)
                    return net.data
                }
            }
            if (existing) await db.dynamicModules.delete(existing.pk)
            await queueAndSync({
                enterpriseId,
                kind: 'module:delete',
                targetId: resolvedId,
                body: {},
                label: `Удаление модуля «${existing?.doc?.name || resolvedId}»`
            })
            return { success: true, _offlineQueued: true } as T
        }
    }

    const moduleFilesMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/dynamicModules\/([^/]+)\/files$/)
    if (moduleFilesMatch) {
        const key = decodeURIComponent(moduleFilesMatch[2]!)
        const all = await db.dynamicModules.where('enterpriseId').equals(enterpriseId).toArray()
        const existing = all.find((r) => r._id === key || r.fileName === key) || null

        if (method === 'GET') {
            const net = await tryNetwork()
            if (net.ok) return net.data
            if (existing) {
                return {
                    success: true,
                    mainFile: {
                        name: `${existing.doc.fileName}.${existing.doc.format}`,
                        path: `${existing.doc.fileName}.${existing.doc.format}`,
                        format: existing.doc.format,
                        code: existing.doc.code || ''
                    },
                    files: existing.doc.files || []
                } as T
            }
            throw buildModuleOfflineError('Файлы модуля не кэшированы для офлайн-работы')
        }

        if (method === 'POST') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) return net.data
            }
            if (existing) {
                let files: any[] = Array.isArray(existing.doc.files) ? [...existing.doc.files] : []
                const { action, file, oldPath } = body
                const now = new Date().toISOString()
                if (action === 'add') files.push({ ...file, createdAt: now, updatedAt: now })
                else if (action === 'update') {
                    let idx = oldPath ? files.findIndex((f) => f.path === oldPath) : -1
                    if (idx === -1) idx = files.findIndex((f) => f.path === file?.path)
                    if (idx === -1) files.push({ ...file, createdAt: now, updatedAt: now })
                    else files[idx] = { ...files[idx], ...file, updatedAt: now }
                } else if (action === 'delete') {
                    files = files.filter((f) => f.path !== file?.path)
                }
                await db.dynamicModules.put({
                    ...existing,
                    doc: { ...existing.doc, files, updatedAt: now },
                    updatedAt: Date.now()
                })
                await queueAndSync({
                    enterpriseId,
                    kind: 'module:files',
                    targetId: existing._id,
                    body,
                    label: `Изменение файлов модуля «${existing.doc.name}»`
                })
                return { success: true, files, _offlineQueued: true } as T
            }
        }
    }

    const moduleDepsMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/dynamicModules\/([^/]+)\/dependencies$/)
    if (moduleDepsMatch) {
        const key = decodeURIComponent(moduleDepsMatch[2]!)
        const all = await db.dynamicModules.where('enterpriseId').equals(enterpriseId).toArray()
        const existing = all.find((r) => r._id === key || r.fileName === key) || null
        if (method === 'GET') {
            const net = await tryNetwork()
            if (net.ok) return net.data
            if (existing) {
                return {
                    dependencies: existing.doc.dependencies || {},
                    devDependencies: existing.doc.devDependencies || {},
                    serverEntry: existing.doc.serverEntry || '',
                    composables: existing.doc.composables || []
                } as T
            }
        } else if (method === 'POST') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) return net.data
            }
            if (existing) {
                const pkgType = body.packageType === 'devDependencies' ? 'devDependencies' : 'dependencies'
                const nextDeps = { ...(existing.doc[pkgType] || {}) }
                if (body.action === 'add') nextDeps[body.packageName] = body.version || 'latest'
                else if (body.action === 'remove') delete nextDeps[body.packageName]
                await db.dynamicModules.put({
                    ...existing,
                    doc: { ...existing.doc, [pkgType]: nextDeps },
                    updatedAt: Date.now()
                })
                await queueAndSync({
                    enterpriseId,
                    kind: 'module:deps',
                    targetId: existing._id,
                    body,
                    label: `Обновление зависимостей модуля «${existing.doc.name}»`
                })
                return { success: true, [pkgType]: nextDeps, _offlineQueued: true } as T
            }
        }
    }

    // =========================================================================
    // 5. Plugins REST Endpoints (fallback when used instead of MoloDB)
    // =========================================================================
    if (pathname === `/api/enterprises/${enterpriseId}/plugins`) {
        if (method === 'GET') {
            const net = await tryNetwork()
            if (net.ok) {
                const list = (net.data as any)?.plugins || []
                for (const p of list) {
                    const id = String(p._id || p.name)
                    await db.plugins.put({
                        pk: entPk(enterpriseId, id),
                        enterpriseId,
                        _id: id,
                        name: String(p.name || id),
                        doc: toPlain(p),
                        updatedAt: Date.now()
                    })
                }
                return net.data
            }
            const res = await runLocalDbOp(enterpriseId, 'company', 'plugins', { op: 'find', limit: 500 })
            return { success: true, plugins: res.items, total: res.items.length } as T
        }

        if (method === 'POST') {
            const pluginId = String(body._id || generateObjectId())
            const preparedBody = { ...body, _id: pluginId }
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork({ ...options, body: preparedBody })
                if (net.ok) {
                    const p = (net.data as any)?.plugin
                    if (p?._id) {
                        await db.plugins.put({
                            pk: entPk(enterpriseId, String(p._id)),
                            enterpriseId,
                            _id: String(p._id),
                            name: String(p.name || p._id),
                            doc: toPlain(p),
                            updatedAt: Date.now()
                        })
                    }
                    return net.data
                }
            }
            const local = await runLocalDbOp(enterpriseId, 'company', 'plugins', { op: 'insert', doc: preparedBody })
            await queueAndSync({
                enterpriseId,
                kind: 'plugin:create',
                targetId: pluginId,
                body: preparedBody,
                label: `Создание плагина «${preparedBody.title || preparedBody.name}»`
            })
            return { success: true, plugin: local.item, _offlineQueued: true } as T
        }
    }

    const pluginItemMatch = pathname.match(/^\/api\/enterprises\/([^/]+)\/plugins\/([^/]+)$/)
    if (pluginItemMatch && (method === 'PUT' || method === 'DELETE')) {
        const pluginId = decodeURIComponent(pluginItemMatch[2]!)
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                if (method === 'DELETE') {
                    await runLocalDbOp(enterpriseId, 'company', 'plugins', { op: 'delete', id: pluginId })
                } else if ((net.data as any)?.plugin) {
                    const p = (net.data as any).plugin
                    await db.plugins.put({
                        pk: entPk(enterpriseId, String(p._id)),
                        enterpriseId,
                        _id: String(p._id),
                        name: String(p.name || p._id),
                        doc: toPlain(p),
                        updatedAt: Date.now()
                    })
                }
                return net.data
            }
        }
        if (method === 'PUT') {
            const res = await runLocalDbOp(enterpriseId, 'company', 'plugins', { op: 'update', id: pluginId, patch: body })
            await queueAndSync({
                enterpriseId,
                kind: 'plugin:update',
                targetId: pluginId,
                body,
                label: `Обновление плагина «${pluginId}»`
            })
            return { success: true, plugin: res.item, _offlineQueued: true } as T
        } else {
            await runLocalDbOp(enterpriseId, 'company', 'plugins', { op: 'delete', id: pluginId })
            await queueAndSync({
                enterpriseId,
                kind: 'plugin:delete',
                targetId: pluginId,
                body: {},
                label: `Удаление плагина «${pluginId}»`
            })
            return { success: true, _offlineQueued: true } as T
        }
    }

    // =========================================================================
    // 6. Menu Endpoints
    // =========================================================================
    if (pathname === '/api/menu') {
        if (method === 'GET') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            const net = await tryNetwork()
            if (net.ok) {
                const groups = (net.data as any)?.groups || []
                if (!hasPending && groups.length > 0) {
                    await db.menuGroups.where('enterpriseId').equals(enterpriseId).delete()
                    for (const g of groups) {
                        const gid = String(g.id || g.placeName || g._id)
                        await db.menuGroups.put({
                            pk: entPk(enterpriseId, gid),
                            enterpriseId,
                            id: gid,
                            order: Number(g.order || 0),
                            doc: toPlain(g),
                            updatedAt: Date.now()
                        })
                    }
                    return net.data
                }
            }
            const cached = await db.menuGroups.where('enterpriseId').equals(enterpriseId).toArray()
            if (cached.length > 0) {
                return {
                    groups: cached.sort((a, b) => a.order - b.order).map((g) => g.doc)
                } as T
            }
            if (net.ok) return net.data
            throw net.err
        }

        if (method === 'POST') {
            const hasPending = await hasPendingOutbox(enterpriseId)
            if (!hasPending) {
                const net = await tryNetwork()
                if (net.ok) return net.data
            }
            const local = await applyMenuPostLocal(enterpriseId, body)
            await queueAndSync({
                enterpriseId,
                kind: 'menu:post',
                body: { ...body, enterpriseId },
                label: 'Изменение структуры меню'
            })
            return local as T
        }
    }

    if (pathname === '/api/menu/location' && method === 'GET') {
        const net = await tryNetwork()
        if (net.ok) return net.data
        const cached = await db.menuGroups.where('enterpriseId').equals(enterpriseId).toArray()
        const locations = cached
            .sort((a, b) => a.order - b.order)
            .map((g) => ({
                groupId: g.doc._id || g.id,
                groupTitle: g.doc.title,
                locations: (g.doc.items || []).map((item: any) => ({
                    id: item.id || item._id,
                    title: item.title,
                    placeName: item.placeName,
                    type: item.type
                }))
            }))
        return { locations } as T
    }

    if (pathname === '/api/menu/module' && method === 'POST') {
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) return net.data
        }
        const local = await applyMenuModuleLocal(enterpriseId, body)
        await queueAndSync({
            enterpriseId,
            kind: 'menu:module',
            body: { ...body, enterpriseId },
            label: `Добавление модуля в меню`
        })
        return local as T
    }

    const menuDeleteMatch = pathname.match(/^\/api\/menu\/([^/]+)$/)
    if (menuDeleteMatch && method === 'DELETE') {
        const id = decodeURIComponent(menuDeleteMatch[1]!)
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                await applyMenuDeleteLocal(enterpriseId, id)
                return net.data
            }
        }
        const res = await applyMenuDeleteLocal(enterpriseId, id)
        await queueAndSync({
            enterpriseId,
            kind: 'menu:delete',
            targetId: id,
            body: {},
            label: 'Удаление пункта меню'
        })
        return res as T
    }

    // =========================================================================
    // 7. Enterprise Access / Members / Profile
    // =========================================================================
    if (
        isRead &&
        (pathname === `/api/enterprises/${enterpriseId}/me` ||
            pathname === `/api/enterprises/${enterpriseId}/members` ||
            pathname === `/api/enterprises/${enterpriseId}/profile` ||
            pathname === `/api/enterprises/${enterpriseId}/moloEndpoints`)
    ) {
        const cacheKey = entPk(enterpriseId, `route:${pathname}`)
        const net = await tryNetwork()
        if (net.ok) {
            await db.kvCache.put({
                key: cacheKey,
                enterpriseId,
                value: toPlain(net.data),
                updatedAt: Date.now()
            })
            return net.data
        }
        const cached = await db.kvCache.get(cacheKey)
        if (cached) return cached.value as T
        throw net.err
    }

    if (pathname === `/api/enterprises/${enterpriseId}/profile` && method === 'PUT') {
        const cacheKey = entPk(enterpriseId, `route:${pathname}`)
        const hasPending = await hasPendingOutbox(enterpriseId)
        if (!hasPending) {
            const net = await tryNetwork()
            if (net.ok) {
                await db.kvCache.put({
                    key: cacheKey,
                    enterpriseId,
                    value: toPlain(net.data),
                    updatedAt: Date.now()
                })
                return net.data
            }
        }
        const cached = await db.kvCache.get(cacheKey)
        const nextProfile = { ...(cached?.value?.profile || {}), ...body, _id: enterpriseId }
        await db.kvCache.put({
            key: cacheKey,
            enterpriseId,
            value: { success: true, profile: nextProfile },
            updatedAt: Date.now()
        })
        await queueAndSync({
            enterpriseId,
            kind: 'profile:put',
            targetId: enterpriseId,
            body,
            label: 'Обновление реквизитов предприятия'
        })
        return { success: true, message: 'Сохранено локально (ждёт сеть)', profile: nextProfile, _offlineQueued: true } as T
    }

    return rawFetch<T>(request, options)
}
