import { onMounted, onUnmounted } from 'vue'
import { useRouter } from '#imports'
import { useAppStore } from '~~/stores/appStore'

/**
 * Синхронизирует сессию и права доступа с сервером при монтировании и возврате фокуса.
 * При отзыве или недействительности серверной сессии (401) немедленно возвращает на страницу входа.
 */
export function useAccessSync() {
    const appStore = useAppStore()
    const router = useRouter()

    const refreshNow = async (force = false) => {
        appStore.loadEnterpriseFromStorage()
        if (appStore.getEnterpriseId()) {
            const res = await appStore.refreshAccess(force)
            if (res === 'unauthorized') {
                await router.replace('/')
            }
        } else {
            const res = await appStore.verifyUserSession()
            if (res === 'unauthorized') {
                await router.replace('/')
            }
        }
    }

    const onVisibility = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            void refreshNow(false)
        }
    }

    onMounted(() => {
        void refreshNow(false)
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onVisibility)
        }
    })

    onUnmounted(() => {
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', onVisibility)
        }
    })

    return { refreshNow }
}
