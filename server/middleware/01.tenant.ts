import { defineEventHandler } from 'h3'
import { resolveTenantId } from '~~/server/utils/tenant/tenantContext'

export default defineEventHandler(async (event) => {
    const path = event.path || ''
    if (!path.startsWith('/api/')) return
    const tenantId = await resolveTenantId(event)
    if (tenantId) {
        event.context.enterpriseId = tenantId
    }
})
