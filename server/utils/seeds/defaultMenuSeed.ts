// server/utils/seeds/defaultMenuSeed.ts
// Меню инициализируется и хранится строго внутри базы предприятия (molo_ent_<id>, коллекция menus).
import { getTenantConnection } from '~~/server/utils/tenant/tenantDb'

const syncedMenuTenants = new Set<string>()

export const DEFAULT_MENU_TREE = [
    {
        id: 'company',
        placeName: 'company',
        title: 'Настройки предприятия',
        icon: 'management',
        order: 1,
        requiredRole: ['Управляющий', 'Администратор'],
        isActive: true,
        type: 'menu',
        items: [
            {
                id: 'enterprise',
                placeName: 'enterprise',
                title: 'Предприятие',
                icon: 'construction',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: true,
                items: [
                    {
                        id: 'register',
                        placeName: 'register',
                        title: 'Регистрация предприятия',
                        icon: 'user-plus',
                        type: 'item',
                        requiredRole: ['Управляющий', 'Администратор'],
                        isActive: true,
                        componentName: 'Register'
                    },
                    {
                        id: 'login',
                        placeName: 'login',
                        title: 'Войти в предприятие',
                        icon: 'key',
                        type: 'item',
                        requiredRole: ['Управляющий', 'Администратор'],
                        isActive: true,
                        componentName: 'Login'
                    },
                    {
                        id: 'control',
                        placeName: 'control',
                        title: 'Управление предприятием',
                        icon: 'management',
                        type: 'item',
                        requiredRole: ['Управляющий', 'Администратор'],
                        isActive: true,
                        componentName: 'Control'
                    }
                ]
            },
            {
                id: 'molodb',
                placeName: 'molodb',
                title: 'Базы данных (MoloDB)',
                icon: 'database',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: true,
                componentName: 'MoloDBStudio'
            },
            {
                id: 'termsOfUse',
                placeName: 'termsOfUse',
                title: 'Условия пользования',
                icon: 'file-text',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: false,
                componentName: 'TermsOfUse'
            }
        ]
    },
    {
        id: 'workspace_group',
        placeName: 'workspace_group',
        title: 'Рабочее пространство',
        icon: 'folder',
        order: 2,
        requiredRole: ['Сотрудник', 'Управляющий', 'Администратор'],
        isActive: true,
        type: 'menu',
        items: [
            {
                id: 'workspace',
                placeName: 'workspace',
                title: 'Пространство',
                icon: 'folder-open',
                type: 'item',
                isActive: true,
                componentName: 'Workspace'
            },
            {
                id: 'directory',
                placeName: 'directory',
                title: 'Справочники',
                icon: 'glossary',
                type: 'item',
                isActive: true,
                componentName: 'Directory'
            }
        ]
    },
    {
        id: 'settings',
        placeName: 'settings',
        title: 'Настройки',
        icon: 'settings',
        order: 3,
        requiredRole: ['Сотрудник', 'Управляющий', 'Администратор'],
        isActive: true,
        type: 'menu',
        items: [
            {
                id: 'customisation',
                placeName: 'customisation',
                title: 'Кастомизация',
                icon: 'palette',
                type: 'item',
                requiredRole: ['Сотрудник', 'Управляющий', 'Администратор'],
                isActive: true,
                componentName: 'Customisation'
            }
        ]
    },
    {
        id: 'configurator',
        placeName: 'configurator',
        title: 'Конфигуратор MoloFlow',
        icon: 'it',
        order: 4,
        requiredRole: ['Управляющий', 'Администратор'],
        isActive: true,
        type: 'module',
        items: [
            {
                id: 'modules',
                placeName: 'modules',
                title: 'Создание модуля',
                icon: 'code',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: true,
                componentName: 'Creature'
            },
            {
                id: 'plugins',
                placeName: 'plugins',
                title: 'Создание плагина',
                icon: 'plug',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: true,
                componentName: 'Plugins'
            },
            {
                id: 'browser',
                placeName: 'browser',
                title: 'Браузер',
                icon: 'globe',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: true,
                componentName: 'Browser'
            },
            {
                id: 'preview',
                placeName: 'preview',
                title: 'Предпоказ модуля',
                icon: 'eye',
                type: 'item',
                requiredRole: ['Управляющий', 'Администратор'],
                isActive: false,
                componentName: 'Preview'
            }
        ]
    }
]

export async function syncTenantMenu(enterpriseId: string, force = false) {
    if (!force && syncedMenuTenants.has(enterpriseId)) return
    try {
        const conn = getTenantConnection(enterpriseId)
        const col = conn.db?.collection('menus')
        if (!col) return

        const allDocs = await col.find({}).toArray()
        const seenTenantKeys = new Set<string>()
        const tenantDuplicateIds: any[] = []

        const mergeItems = (existingItems: any[], defItems: any[]): boolean => {
            let changed = false
            for (const defItem of (defItems || [])) {
                const found = existingItems.find(
                    (it: any) => it.id === defItem.id || it.placeName === defItem.placeName
                )
                if (!found) {
                    existingItems.push(defItem)
                    changed = true
                } else {
                    if (defItem.icon && (!found.icon || force)) {
                        found.icon = defItem.icon
                        changed = true
                    }
                    if (defItem.items?.length) {
                        found.items = found.items || []
                        if (mergeItems(found.items, defItem.items)) {
                            changed = true
                        }
                    }
                }
            }
            return changed
        }

        for (const doc of allDocs) {
            const key = String(doc.id || doc.placeName || '')
            if (key) {
                if (seenTenantKeys.has(key)) {
                    tenantDuplicateIds.push(doc._id)
                } else {
                    seenTenantKeys.add(key)
                }
            }
        }
        if (tenantDuplicateIds.length > 0) {
            await col.deleteMany({ _id: { $in: tenantDuplicateIds } })
        }

        const count = await col.countDocuments()
        if (count === 0) {
            const now = new Date()
            const docs = DEFAULT_MENU_TREE.map((g) => ({
                ...g,
                enterpriseId,
                createdAt: now,
                updatedAt: now
            }))
            await col.insertMany(docs)
            syncedMenuTenants.add(enterpriseId)
            return
        }

        for (const defGroup of DEFAULT_MENU_TREE) {
            const existing = await col.findOne({
                $or: [{ id: defGroup.id }, { placeName: defGroup.placeName }]
            })

            if (!existing) {
                await col.insertOne({
                    ...defGroup,
                    enterpriseId,
                    createdAt: new Date(),
                    updatedAt: new Date()
                })
            } else {
                const existingItems = existing.items || []
                let modified = mergeItems(existingItems, defGroup.items || [])

                const updateDoc: any = { $set: { updatedAt: new Date() } }
                if (defGroup.icon && (!existing.icon || force)) {
                    updateDoc.$set.icon = defGroup.icon
                    modified = true
                }
                if (modified) {
                    updateDoc.$set.items = existingItems
                }
                if (force) {
                    updateDoc.$set.title = defGroup.title
                    updateDoc.$set.order = defGroup.order
                    updateDoc.$set.isActive = defGroup.isActive
                    updateDoc.$set.type = defGroup.type
                }

                if (modified || force) {
                    await col.updateOne({ _id: existing._id }, updateDoc)
                }
            }
        }
        syncedMenuTenants.add(enterpriseId)
    } catch (err: any) {
        console.error('[syncTenantMenu] Ошибка синхронизации меню предприятия:', err?.message || err)
    }
}

export async function syncDefaultMenu(enterpriseId?: string, force = false) {
    if (enterpriseId) {
        await syncTenantMenu(enterpriseId, force)
    }
    return true
}

export async function seedDefaultMenu(enterpriseId?: string) {
    if (enterpriseId) {
        return syncTenantMenu(enterpriseId, false)
    }
    return true
}