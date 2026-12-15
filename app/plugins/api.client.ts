import { defineNuxtPlugin } from '#app'
import { ofetch } from 'ofetch'
import { executeWithOfflineSupport } from '~/utils/offline/offlineFetchHandler'

export default defineNuxtPlugin(() => {
    function resolveClientEnterpriseId(): string {
        if (typeof window === 'undefined') return ''
        try {
            const raw = localStorage.getItem('currentEnterprise')
            if (raw) {
                const parsed = JSON.parse(raw)
                const id = parsed?._id || parsed?.id
                if (id) return String(id).trim()
            }
        } catch {}

        try {
            const token = localStorage.getItem('enterprise_token')
            if (token && token.includes('.')) {
                const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')))
                if (payload?.enterpriseId) return String(payload.enterpriseId).trim()
            }
        } catch {}

        return ''
    }

    function resolveClientTokens(): { userToken: string; enterpriseToken: string } {
        if (typeof window === 'undefined') return { userToken: '', enterpriseToken: '' }
        const enterpriseToken = localStorage.getItem('enterprise_token') || ''
        const userToken = localStorage.getItem('token') || ''
        return {
            userToken: userToken.includes('.') ? userToken : '',
            enterpriseToken: enterpriseToken.includes('.') ? enterpriseToken : ''
        }
    }

    let redirectingToLogin = false

    const baseFetch = ofetch.create({
        onRequest({ options }) {
            const headers: Record<string, string> = {}

            if (options.headers instanceof Headers) {
                options.headers.forEach((v, k) => { headers[k.toLowerCase()] = v })
            } else if (Array.isArray(options.headers)) {
                options.headers.forEach(([k, v]) => { headers[k.toLowerCase()] = String(v) })
            } else if (options.headers) {
                Object.entries(options.headers).forEach(([k, v]) => { headers[k.toLowerCase()] = String(v) })
            }

            const entId = resolveClientEnterpriseId()
            if (entId && !headers['x-enterprise-id']) {
                headers['x-enterprise-id'] = entId
            }

            const { userToken, enterpriseToken } = resolveClientTokens()
            if (userToken && !headers['authorization']) {
                headers['authorization'] = `Bearer ${userToken}`
            }
            if (enterpriseToken && !headers['x-enterprise-token']) {
                headers['x-enterprise-token'] = enterpriseToken
            }

            options.headers = headers
        },
        onResponseError({ request, response }) {
            if (typeof window === 'undefined') return
            if (response.status !== 401) return

            const url = String(request || '')
            const code = (response._data as any)?.data?.code
            if (code !== 'SESSION_INVALID') return
            if (url.includes('/api/users/login') || url.includes('/api/users/2fa-login')) return

            for (const key of ['user', 'userId', 'token', 'currentEnterprise', 'enterprise_token', 'lastLoginType', 'molo_session_fp']) {
                localStorage.removeItem(key)
            }
            const path = window.location.pathname
            if (!redirectingToLogin && path !== '/' && path !== '/register') {
                redirectingToLogin = true
                window.location.replace('/')
            }
        }
    })

    const offlineAwareFetch = ((request: any, options?: any) =>
        executeWithOfflineSupport(String(request), options, baseFetch as any)) as typeof baseFetch

    Object.assign(offlineAwareFetch, baseFetch)
    globalThis.$fetch = offlineAwareFetch
})
