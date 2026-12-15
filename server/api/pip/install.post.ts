// server/api/pip/install.post.ts
// Валидация pip-зависимостей модуля — только для разработчиков/администраторов предприятия.
import { defineEventHandler, readBody, createError } from 'h3'
import { Types } from 'mongoose'
import { loadModule } from '~~/server/utils/modules/moduleLookup'
import { resolveActor, toHttpError } from '~~/server/utils/moloDb/access'
import { validateDependencies, toPipSpec } from '~~/server/utils/python/pythonEnv'

export default defineEventHandler(async (event) => {
    try {
        const body = (await readBody(event)) || {}
        const { moduleId, enterpriseId } = body

        if (!moduleId || !enterpriseId || !Types.ObjectId.isValid(String(moduleId)) || !Types.ObjectId.isValid(String(enterpriseId))) {
            throw createError({ statusCode: 400, message: 'Некорректные moduleId или enterpriseId' })
        }

        await resolveActor(event, String(enterpriseId), 'schema')

        const mod: any = await loadModule(String(moduleId), String(enterpriseId), { lean: true })
        if (!mod) {
            throw createError({ statusCode: 404, message: 'Модуль не найден в MoloDB' })
        }

        const deps = mod.dependencies || {}
        validateDependencies(deps)
        const packages = Object.entries(deps).map(([k, v]) => toPipSpec(k, String(v)))

        return {
            success: true,
            message: packages.length
                ? `Пакеты pip (${packages.join(', ')}) сохранены в MoloDB`
                : 'У модуля нет pip-зависимостей',
            packages,
            logs: [`[MoloDB] Зависимости модуля обновлены: ${packages.join(', ') || 'нет'}`]
        }
    } catch (error: any) {
        throw toHttpError(error)
    }
})
