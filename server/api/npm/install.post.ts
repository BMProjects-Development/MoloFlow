// server/api/npm/install.post.ts
// Установка npm-зависимостей модуля — только для разработчиков/администраторов предприятия.
import { createError, defineEventHandler, readBody } from 'h3'
import { Types } from 'mongoose'
import { getModuleSandbox } from '~~/app/utils/moduleSandbox'
import { resolveActor, toHttpError } from '~~/server/utils/moloDb/access'

export default defineEventHandler(async (event) => {
    try {
        const body = (await readBody(event)) || {}
        const { moduleId, enterpriseId, forceReinstall = false } = body

        if (!moduleId || !enterpriseId || !Types.ObjectId.isValid(String(moduleId)) || !Types.ObjectId.isValid(String(enterpriseId))) {
            throw createError({ statusCode: 400, message: 'Некорректные moduleId или enterpriseId' })
        }

        await resolveActor(event, String(enterpriseId), 'schema')

        const sandbox = await getModuleSandbox(String(moduleId), String(enterpriseId))
        if (forceReinstall) {
            await sandbox.reinstallDependencies()
        } else {
            await sandbox.prepare()
        }
        return {
            success: true,
            message: forceReinstall ? 'Dependencies reinstalled successfully' : 'Dependencies are ready'
        }
    } catch (error: any) {
        throw toHttpError(error)
    }
})
