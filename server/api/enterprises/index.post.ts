// server/api/enterprises/index.post.ts
import { defineEventHandler, readBody } from 'h3'
import { createEnterprise } from '~~/server/utils/tenant/enterpriseRegistry'
import { requireSessionIdentity } from '~~/server/utils/auth/authIdentity'

export default defineEventHandler(async (event) => {
    const identity = await requireSessionIdentity(event)
    const body = (await readBody(event)) || {}
    const enterprise = await createEnterprise(body, identity.userId)
    return { success: true, message: 'Предприятие успешно создано', enterprise }
})
