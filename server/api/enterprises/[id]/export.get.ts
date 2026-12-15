// server/api/enterprises/[id]/export.get.ts
// Полный экспорт данных предприятия из его изолированной БД MoloDB в ZIP-архив.
// Доступен только Администратору или Управляющему данного предприятия.
import { defineEventHandler, getRouterParam, createError } from 'h3'
import { Types } from 'mongoose'
// @ts-ignore
import archiver from 'archiver'
import { PassThrough } from 'stream'
import { Enterprise } from '~~/server/models/enterprise.model'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { checkEnterpriseAccess } from '~~/server/utils/auth/enterpriseAuth'

function safeZipFileName(raw: unknown, fallback: string): string {
    const clean = String(raw || '')
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(/\.{2,}/g, '_')
        .trim()
        .slice(0, 120)
    return clean || fallback
}

export default defineEventHandler(async (event) => {
    const enterpriseId = getRouterParam(event, 'id') || getRouterParam(event, 'enterpriseId')

    if (!enterpriseId || !Types.ObjectId.isValid(enterpriseId)) {
        throw createError({ statusCode: 400, message: 'Некорректный ID предприятия' })
    }

    // Обязательная проверка доступа: полный экспорт базы разрешён только Администратору или Управляющему
    await checkEnterpriseAccess(event, enterpriseId, ['Администратор', 'Управляющий'])

    const enterprise: any = await Enterprise.findById(enterpriseId).select('-keypass').lean()
    if (!enterprise) {
        throw createError({ statusCode: 404, message: 'Предприятие не найдено' })
    }

    const {
        WorkspaceFolder,
        WorkspaceDocument,
        DirectoryItem,
        DirectoryDefinition,
        DynamicModule,
        Plugin,
        Menu
    } = tenantModels(enterpriseId)

    const [folders, documents, directoryDefs, directoryItems, modules, plugins, menus] = await Promise.all([
        WorkspaceFolder.find().lean(),
        WorkspaceDocument.find().lean(),
        DirectoryDefinition.find().lean(),
        DirectoryItem.find().lean(),
        DynamicModule.find().select('-clientBundle').lean(),
        Plugin.find().lean(),
        Menu.find().lean()
    ])

    const archive = archiver('zip', { zlib: { level: 9 } })
    const stream = new PassThrough()

    const safeInn = safeZipFileName(enterprise.inn || enterpriseId, enterpriseId)
    event.node.res.setHeader('Content-Type', 'application/zip')
    event.node.res.setHeader(
        'Content-Disposition',
        `attachment; filename="enterprise_${safeInn}_export.zip"`
    )

    archive.pipe(stream)

    const exportManifest = {
        exportDate: new Date().toISOString(),
        enterprise: {
            _id: enterprise._id,
            enterpriseName: enterprise.enterpriseName,
            inn: enterprise.inn,
            status: enterprise.status,
            createdAt: enterprise.createdAt
        },
        schema: {
            directoryDefinitions: directoryDefs,
            directories: directoryItems,
            modules,
            plugins,
            menus
        },
        workspace: {
            folders,
            documentsMeta: documents.map(({ content, ...meta }: any) => meta)
        }
    }

    archive.append(JSON.stringify(exportManifest, null, 2), { name: 'manifest.json' })

    const usedNames = new Set<string>()
    for (const doc of documents) {
        const ext = doc.type === 'excel' ? 'json' : doc.type === 'word' ? 'html' : 'bin'
        let baseName = safeZipFileName(doc.name, String(doc._id))
        let entryName = `workspace_files/${baseName}.${ext}`
        if (usedNames.has(entryName)) {
            entryName = `workspace_files/${baseName}_${String(doc._id)}.${ext}`
        }
        usedNames.add(entryName)
        const content = typeof doc.content === 'object' ? JSON.stringify(doc.content, null, 2) : String(doc.content || '')
        archive.append(content, { name: entryName })
    }

    await archive.finalize()
    return stream
})
