<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { getMonacoLanguage, buildEditorFiles } from '~~/app/composables/monaco/index'
import { useAppStore } from '~~/stores/appStore'
import { buildAuthHeaders } from '~~/server/utils/auth/authContext'
import { useMenuStore } from '~~/stores/menuStore'
import { useModulesStore } from '~~/stores/modulesStore'
import { useWindowManager } from '~~/app/composables/window/useWindowManager'
import { useMonacoFiles } from '~~/app/composables/useMonacoFiles'
import { useModuleService } from '~~/app/composables/compiler/useModuleService'
import { useModuleCache } from '~~/app/composables/compiler/useModuleCache'
import { useNotifications } from '~~/app/composables/useNotifications'
import { useLogger } from '~~/app/composables/useLogger'

import jsIcon from '~~/app/assets/icons/js.svg'
import tsIcon from '~~/app/assets/icons/ts.svg'
import vueIcon from '~~/app/assets/icons/vue.svg'
import pyIcon from '~~/app/assets/icons/py.svg'

defineOptions({
  inheritAttrs: false
})

const props = defineProps<{
  initialModuleId?: string
}>()

const emit = defineEmits(['close', 'saved'])

const ENTRY_TAB_ID = '__entry__'
const DEPS_TAB_ID = '__deps__'
const INTERNAL_DND_MIME = 'application/x-moloflow-tree-file'
const SUPPORTED_EXTS = new Set(['vue', 'ts', 'js', 'py', 'json', 'env'])
const IGNORED_DIRS = new Set(['node_modules', '.git', '.nuxt', '.output', 'dist', '__pycache__', '.venv', 'venv', '.idea', '.vscode'])
const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024

const LS_EXPLORER_W = 'moloflow:ide:explorerWidth'
const LS_INSPECTOR_W = 'moloflow:ide:inspectorWidth'

type SupportedFormat = 'vue' | 'js' | 'ts' | 'py' | 'json' | 'env'

const monacoEditorRef = ref<any>(null)
const fileUploadInputRef = ref<HTMLInputElement | null>(null)

const { updateFiles: updateMonacoFiles } = useMonacoFiles()
const moduleService = useModuleService()
const moduleCache = useModuleCache()
const { updateWindowData, closeWindow, openPreviewWindow } = useWindowManager()
const { addNotification } = useNotifications('Создание модуля')
const { addLog } = useLogger('Создание модуля')

const appStore = useAppStore()
const apiFetch = <T = any>(url: string, opts: any = {}) =>
    $fetch<T>(url, { ...opts, headers: { ...buildAuthHeaders(appStore.currentUser?._id), ...(opts.headers || {}) } })

const menuStore = useMenuStore()
const modulesStore = useModulesStore()

const { locations, selectedGroupId, selectedParentId, tree } = storeToRefs(menuStore)
const {
  formData,
  moduleFiles,
  loadingFiles,
  selectedModuleId,
  isEditing,
  enterpriseModules: modules
} = storeToRefs(modulesStore)

const previewWindowId = ref<string | null>(null)
const loadingUPD = ref(false)
const loadingDEP = ref(false)
const savingSubfile = ref(false)
const importingFiles = ref(false)
const newDepName = ref('')
const newDepVersion = ref('')
const menuLocationModalOpen = ref(false)
const adding = ref(false)
const creating = ref(false)
const clearingCache = ref(false)
const loading = ref(false)
const isDeletingModule = ref(false)
const showDeleteConfirm = ref(false)

const showExplorer = ref(true)
const showInspector = ref(true)
const explorerWidth = ref(240)
const inspectorWidth = ref(300)
const resizingSide = ref<'explorer' | 'inspector' | null>(null)
let resizeStartX = 0
let resizeStartWidth = 0

const openTabs = ref<string[]>([ENTRY_TAB_ID])
const activeTabId = ref<string>(ENTRY_TAB_ID)
const fileDrafts = ref<Record<string, string>>({})
const savedEntryCode = ref<string>('')

const expandedFolders = ref<Set<string>>(new Set())
const virtualFolders = ref<string[]>([])
const treeSearch = ref('')

const draggingFilePath = ref<string | null>(null)
const dropTargetFolder = ref<string | null>(null)
const isExternalDragOver = ref(false)
let hoverExpandTimer: ReturnType<typeof setTimeout> | null = null
let hoverExpandPath: string | null = null
let editorSyncTimer: ReturnType<typeof setTimeout> | null = null

const showFileModal = ref(false)
const fileForm = ref({
  name: '',
  path: '',
  format: 'vue' as SupportedFormat,
  isServer: false
})
const editingFilePath = ref<string | null>(null)

const showFolderModal = ref(false)
const newFolderPath = ref('')

const pendingDeleteFilePath = ref<string | null>(null)
const showDeleteFileConfirm = ref(false)

const pyConsoleRef = ref<any>(null)
const showPyConsole = ref(false)
const runPython = async () => {
  showPyConsole.value = true
  await nextTick()
  pyConsoleRef.value?.run('server')
}

const activeDepTab = ref<'dependencies' | 'devDependencies'>('dependencies')
const tagsInput = ref('')
const composablesInput = ref('')

const availableFormats = [
  { label: '.vue', value: 'vue' },
  { label: '.ts', value: 'ts' },
  { label: '.js', value: 'js' },
  { label: '.py', value: 'py' }
]

const fileFormats = computed(() =>
    formData.value.format === 'py'
        ? [
          { label: '.py', value: 'py' },
          { label: '.env', value: 'env' },
          { label: '.json', value: 'json' },
          { label: '.ts', value: 'ts' },
          { label: '.js', value: 'js' },
          { label: '.vue', value: 'vue' }
        ]
        : [
          { label: '.vue', value: 'vue' },
          { label: '.ts', value: 'ts' },
          { label: '.js', value: 'js' },
          { label: '.env', value: 'env' },
          { label: '.py', value: 'py' },
          { label: '.json', value: 'json' }
        ]
)

const modalLocationForm = ref({
  title: '',
  placeName: '',
  icon: 'folder',
  type: 'menu' as 'menu' | 'module',
  order: 0,
  requiredRole: ['Управляющий'] as string[],
  parentId: null as string | null
})

const currentUser = computed(() => ({
  _id: appStore.currentUser?._id || 'system',
  name: appStore.currentUser?.name || 'System',
  role: appStore.currentMemberRole || appStore.currentUser?.role || 'system'
}))

const currentDeps = computed(() =>
    activeDepTab.value === 'dependencies'
        ? (formData.value.dependencies || {})
        : (formData.value.devDependencies || {})
)

const totalDepsCount = computed(() =>
    Object.keys(formData.value.dependencies || {}).length +
    Object.keys(formData.value.devDependencies || {}).length
)

const entryFileName = computed(() => `${formData.value.fileName || 'index'}.${formData.value.format}`)
const depsFileName = computed(() => (formData.value.format === 'py' ? 'requirements.txt' : 'package.json'))

const liveModuleFiles = computed(() =>
    moduleFiles.value.map((f: any) => ({
      ...f,
      code: f.path in fileDrafts.value ? fileDrafts.value[f.path] : f.code
    }))
)

const editorFiles = computed(() => buildEditorFiles(formData.value, liveModuleFiles.value))

const cleanPath = (p: string) =>
    String(p || '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/^\/+/, '')
        .replace(/\/+/g, '/')
        .replace(/\/$/, '')

const getExtension = (filename: string): string => {
  const clean = String(filename || '').trim().toLowerCase()
  const base = clean.split('/').pop() || clean
  if (base === '.env' || base.startsWith('.env.')) return 'env'
  const idx = filename.lastIndexOf('.')
  return idx > 0 ? filename.slice(idx + 1).toLowerCase() : ''
}

const stripExtension = (filename: string): string => {
  const clean = String(filename || '').trim()
  const base = clean.split('/').pop() || clean
  if (base === '.env' || base.startsWith('.env.')) return base
  const idx = filename.lastIndexOf('.')
  return idx > 0 ? filename.slice(0, idx) : filename
}

const getFileIcon = (format?: string) => {
  if (format === 'vue') return vueIcon
  if (format === 'ts') return tsIcon
  if (format === 'py') return pyIcon
  if (format === 'js') return jsIcon
  return null
}

const getSubfileByPath = (path: string) =>
    moduleFiles.value.find((f: any) => f.path === path) || null

const isEntryDirty = computed(() => formData.value.code !== savedEntryCode.value)

const isSubfileDirty = (path: string) => {
  const orig = getSubfileByPath(path)
  if (!orig) return false
  if (orig._pendingLocal) return true
  if (!(path in fileDrafts.value)) return false
  return fileDrafts.value[path] !== (orig.code || '')
}

const dirtySubfilesCount = computed(() =>
    moduleFiles.value.filter((f: any) => isSubfileDirty(f.path)).length
)

const isTabDirty = (tabId: string) => {
  if (tabId === ENTRY_TAB_ID) return isEntryDirty.value
  if (tabId === DEPS_TAB_ID) return false
  return isSubfileDirty(tabId)
}

const activeSubfile = computed(() => {
  if (activeTabId.value === ENTRY_TAB_ID || activeTabId.value === DEPS_TAB_ID) return null
  return getSubfileByPath(activeTabId.value)
})

const activeEditorCode = computed(() => {
  if (activeTabId.value === ENTRY_TAB_ID) return formData.value.code
  const sub = activeSubfile.value
  if (!sub) return ''
  return activeTabId.value in fileDrafts.value
      ? fileDrafts.value[activeTabId.value]!
      : (sub.code || '')
})

const activeEditorLanguage = computed(() =>
    activeTabId.value === ENTRY_TAB_ID
        ? getMonacoLanguage(formData.value.format)
        : getMonacoLanguage(activeSubfile.value?.format || 'js')
)

const activeEditorPath = computed(() =>
    activeTabId.value === ENTRY_TAB_ID
        ? `__entry__.${formData.value.format}`
        : activeTabId.value
)

const activeBreadcrumbs = computed(() => {
  const root = formData.value.fileName || formData.value.name || 'module'
  if (activeTabId.value === ENTRY_TAB_ID) return [root, entryFileName.value]
  if (activeTabId.value === DEPS_TAB_ID) return [root, depsFileName.value]
  return [root, ...cleanPath(activeTabId.value).split('/').filter(Boolean)]
})

const handleActiveCodeChange = (code: string) => {
  if (activeTabId.value === ENTRY_TAB_ID) {
    formData.value.code = code
    return
  }
  if (activeTabId.value !== DEPS_TAB_ID) {
    fileDrafts.value = { ...fileDrafts.value, [activeTabId.value]: code }
  }
}

const getTabMeta = (tabId: string) => {
  if (tabId === ENTRY_TAB_ID) {
    return { title: entryFileName.value, format: formData.value.format, closable: false, isDeps: false, isServer: false }
  }
  if (tabId === DEPS_TAB_ID) {
    return { title: depsFileName.value, format: 'json', closable: true, isDeps: true, isServer: false }
  }
  const file = getSubfileByPath(tabId)
  const parts = cleanPath(tabId).split('/')
  return {
    title: parts[parts.length - 1] || file?.name || tabId,
    format: file?.format || 'js',
    closable: true,
    isDeps: false,
    isServer: Boolean(file?.isServerFile)
  }
}

const openTab = (tabId: string) => {
  if (!openTabs.value.includes(tabId)) {
    openTabs.value = [...openTabs.value, tabId]
  }
  activeTabId.value = tabId
}

const closeTab = (tabId: string) => {
  if (tabId === ENTRY_TAB_ID) return
  const idx = openTabs.value.indexOf(tabId)
  if (idx === -1) return
  const nextTabs = openTabs.value.filter(t => t !== tabId)
  openTabs.value = nextTabs.length ? nextTabs : [ENTRY_TAB_ID]
  if (activeTabId.value === tabId) {
    activeTabId.value = openTabs.value[Math.max(0, idx - 1)] || ENTRY_TAB_ID
  }
}

/* ───────────────────────── Ресайз боковых панелей ───────────────────────── */

const startResize = (side: 'explorer' | 'inspector', e: MouseEvent) => {
  e.preventDefault()
  resizingSide.value = side
  resizeStartX = e.clientX
  resizeStartWidth = side === 'explorer' ? explorerWidth.value : inspectorWidth.value
  window.addEventListener('mousemove', onResizeMove)
  window.addEventListener('mouseup', stopResize)
}

const onResizeMove = (e: MouseEvent) => {
  if (!resizingSide.value) return
  const delta = e.clientX - resizeStartX
  if (resizingSide.value === 'explorer') {
    explorerWidth.value = Math.min(460, Math.max(175, resizeStartWidth + delta))
  } else {
    inspectorWidth.value = Math.min(460, Math.max(230, resizeStartWidth - delta))
  }
  monacoEditorRef.value?.layout?.()
}

const stopResize = () => {
  if (resizingSide.value === 'explorer' && import.meta.client) {
    localStorage.setItem(LS_EXPLORER_W, String(explorerWidth.value))
  } else if (resizingSide.value === 'inspector' && import.meta.client) {
    localStorage.setItem(LS_INSPECTOR_W, String(inspectorWidth.value))
  }
  resizingSide.value = null
  window.removeEventListener('mousemove', onResizeMove)
  window.removeEventListener('mouseup', stopResize)
  nextTick(() => monacoEditorRef.value?.layout?.())
}

const resetPaneWidth = (side: 'explorer' | 'inspector') => {
  if (side === 'explorer') {
    explorerWidth.value = 240
    if (import.meta.client) localStorage.setItem(LS_EXPLORER_W, '240')
  } else {
    inspectorWidth.value = 300
    if (import.meta.client) localStorage.setItem(LS_INSPECTOR_W, '300')
  }
  nextTick(() => monacoEditorRef.value?.layout?.())
}

/* ───────────────────────── Дерево проекта ───────────────────────── */

interface FolderBucket {
  name: string
  path: string
  folders: Map<string, FolderBucket>
  files: any[]
}

type ProjectTreeNode =
    | { kind: 'folder'; id: string; name: string; path: string; depth: number; isExpanded: boolean; fileCount: number }
    | { kind: 'file'; id: string; name: string; title: string; path: string; format: string; isServerFile: boolean; depth: number; file: any }

const getDistinctTitle = (rawName?: string, fileNameWithExt?: string) => {
  const cleanName = (rawName || '').trim()
  if (!cleanName) return ''
  const baseFile = stripExtension(fileNameWithExt || '').toLowerCase()
  if (cleanName.toLowerCase() === baseFile || cleanName.toLowerCase() === (fileNameWithExt || '').toLowerCase()) {
    return ''
  }
  return cleanName
}

const countBucketFiles = (bucket: FolderBucket): number => {
  let total = bucket.files.length
  for (const child of bucket.folders.values()) total += countBucketFiles(child)
  return total
}

const collectAllFolderPaths = (files: any[], extraFolders: string[]): string[] => {
  const set = new Set<string>()
  for (const vf of extraFolders) {
    const parts = cleanPath(vf).split('/').filter(Boolean)
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      set.add(acc)
    }
  }
  for (const f of files) {
    const parts = cleanPath(f.path || f.name).split('/').filter(Boolean)
    parts.pop()
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      set.add(acc)
    }
  }
  return Array.from(set)
}

const expandParentsForPath = (fileOrFolderPath: string, isFolder = false) => {
  const parts = cleanPath(fileOrFolderPath).split('/').filter(Boolean)
  if (!isFolder) parts.pop()
  if (!parts.length) return
  const next = new Set(expandedFolders.value)
  let acc = ''
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p
    next.add(acc)
  }
  expandedFolders.value = next
}

const projectTreeNodes = computed<ProjectTreeNode[]>(() => {
  const q = treeSearch.value.trim().toLowerCase()
  const root: FolderBucket = { name: '', path: '', folders: new Map(), files: [] }

  const ensureFolder = (segments: string[]) => {
    let curr = root
    let acc = ''
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg
      if (!curr.folders.has(seg)) {
        curr.folders.set(seg, { name: seg, path: acc, folders: new Map(), files: [] })
      }
      curr = curr.folders.get(seg)!
    }
    return curr
  }

  if (!q) {
    for (const vf of virtualFolders.value) {
      const segs = cleanPath(vf).split('/').filter(Boolean)
      if (segs.length) ensureFolder(segs)
    }
  }

  for (const file of moduleFiles.value) {
    const normalized = cleanPath(file.path || file.name)
    if (q && !normalized.toLowerCase().includes(q) && !(file.name || '').toLowerCase().includes(q)) continue
    const segs = normalized.split('/').filter(Boolean)
    const fileName = segs.pop() || file.name || 'file'
    ensureFolder(segs).files.push({ ...file, _displayName: fileName })
  }

  const flat: ProjectTreeNode[] = []
  const walk = (bucket: FolderBucket, depth: number) => {
    const sortedFolders = Array.from(bucket.folders.values()).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    for (const folder of sortedFolders) {
      const isExpanded = q ? true : expandedFolders.value.has(folder.path)
      flat.push({
        kind: 'folder',
        id: `dir:${folder.path}`,
        name: folder.name,
        path: folder.path,
        depth,
        isExpanded,
        fileCount: countBucketFiles(folder)
      })
      if (isExpanded) walk(folder, depth + 1)
    }

    const sortedFiles = [...bucket.files].sort((a, b) =>
        (a._displayName || a.name).localeCompare(b._displayName || b.name, 'ru')
    )
    for (const file of sortedFiles) {
      const displayName = file._displayName || file.name
      flat.push({
        kind: 'file',
        id: file.path,
        name: displayName,
        title: getDistinctTitle(file.name, displayName),
        path: file.path,
        format: file.format || 'js',
        isServerFile: Boolean(file.isServerFile),
        depth,
        file
      })
    }
  }

  walk(root, 0)
  return flat
})

const toggleFolder = (folderPath: string) => {
  const next = new Set(expandedFolders.value)
  if (next.has(folderPath)) next.delete(folderPath)
  else next.add(folderPath)
  expandedFolders.value = next
}

const expandAllFolders = () => {
  expandedFolders.value = new Set(collectAllFolderPaths(moduleFiles.value, virtualFolders.value))
}

const collapseAllFolders = () => {
  expandedFolders.value = new Set()
}

const hasAnyFolders = computed(() =>
    collectAllFolderPaths(moduleFiles.value, virtualFolders.value).length > 0
)

const allFoldersExpanded = computed(() => {
  const all = collectAllFolderPaths(moduleFiles.value, virtualFolders.value)
  return all.length > 0 && all.every(p => expandedFolders.value.has(p))
})

/* ───────────────────────── Drag-and-Drop (Внутренний + Файлы ОС) ───────────────────────── */

const isExternalFileDrag = (e: DragEvent): boolean => {
  if (draggingFilePath.value) return false
  const types = Array.from(e.dataTransfer?.types || [])
  return types.includes('Files') && !types.includes(INTERNAL_DND_MIME)
}

const clearHoverExpand = () => {
  if (hoverExpandTimer) {
    clearTimeout(hoverExpandTimer)
    hoverExpandTimer = null
  }
  hoverExpandPath = null
}

const resetDndVisualState = () => {
  draggingFilePath.value = null
  dropTargetFolder.value = null
  isExternalDragOver.value = false
  clearHoverExpand()
}

const onTreeFileDragStart = (filePath: string, e: DragEvent) => {
  draggingFilePath.value = filePath
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(INTERNAL_DND_MIME, filePath)
    e.dataTransfer.setData('text/plain', filePath)
  }
}

const onTreeFileDragEnd = () => {
  resetDndVisualState()
}

const onFolderDragOver = (folderPath: string, e: DragEvent) => {
  const external = isExternalFileDrag(e)
  if (!draggingFilePath.value && !external) return

  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = external ? 'copy' : 'move'

  dropTargetFolder.value = folderPath
  isExternalDragOver.value = external

  if (!expandedFolders.value.has(folderPath) && hoverExpandPath !== folderPath) {
    clearHoverExpand()
    hoverExpandPath = folderPath
    hoverExpandTimer = setTimeout(() => {
      const next = new Set(expandedFolders.value)
      next.add(folderPath)
      expandedFolders.value = next
      hoverExpandPath = null
    }, 500)
  }
}

const onRootDragOver = (e: DragEvent) => {
  const external = isExternalFileDrag(e)
  if (!draggingFilePath.value && !external) return

  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = external ? 'copy' : 'move'
  dropTargetFolder.value = ''
  isExternalDragOver.value = external
  clearHoverExpand()
}

const onWorkspaceDragOver = (e: DragEvent) => {
  if (!isExternalFileDrag(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  isExternalDragOver.value = true
  if (dropTargetFolder.value === null) dropTargetFolder.value = ''
}

const onWorkspaceDragLeave = (e: DragEvent) => {
  const current = e.currentTarget as HTMLElement | null
  const related = e.relatedTarget as Node | null
  if (current && related && current.contains(related)) return
  isExternalDragOver.value = false
  dropTargetFolder.value = null
  clearHoverExpand()
}

const moveInternalFile = async (sourcePath: string, targetFolder: string) => {
  const file = getSubfileByPath(sourcePath)
  if (!file) return

  const parts = cleanPath(sourcePath).split('/').filter(Boolean)
  const fileNameWithExt = parts[parts.length - 1] || `${file.name}.${file.format}`
  const cleanTarget = cleanPath(targetFolder)
  const newPath = cleanTarget ? `${cleanTarget}/${fileNameWithExt}` : fileNameWithExt

  if (cleanPath(sourcePath) === newPath) return

  if (moduleFiles.value.some((f: any) => cleanPath(f.path) === newPath)) {
    addNotification('warning', `Файл «${newPath}» уже существует`)
    return
  }

  const nextCode = sourcePath in fileDrafts.value ? fileDrafts.value[sourcePath]! : (file.code || '')
  const nextIsServer = cleanTarget === 'server' || cleanTarget.startsWith('server/')
      ? true
      : Boolean(file.isServerFile)

  if (!selectedModuleId.value || file._pendingLocal) {
    file.path = newPath
    file.isServerFile = nextIsServer
    file.code = nextCode
    openTabs.value = openTabs.value.map(t => (t === sourcePath ? newPath : t))
    if (activeTabId.value === sourcePath) activeTabId.value = newPath
    if (sourcePath in fileDrafts.value) {
      const nextDrafts = { ...fileDrafts.value }
      nextDrafts[newPath] = nextDrafts[sourcePath]!
      delete nextDrafts[sourcePath]
      fileDrafts.value = nextDrafts
    }
    expandParentsForPath(newPath)
    syncEditorFiles()
    addNotification('info', `Перемещено в ${newPath}`)
    return
  }

  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) return

  try {
    loadingUPD.value = true
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/files`, {
      method: 'POST',
      body: {
        action: 'update',
        oldPath: sourcePath,
        file: {
          name: file.name,
          path: newPath,
          format: file.format,
          code: nextCode,
          isServerFile: nextIsServer
        }
      }
    })

    moduleFiles.value = res.files || []
    moduleService.invalidateModule(selectedModuleId.value)
    openTabs.value = openTabs.value.map(t => (t === sourcePath ? newPath : t))
    if (activeTabId.value === sourcePath) activeTabId.value = newPath
    if (sourcePath in fileDrafts.value) {
      const nextDrafts = { ...fileDrafts.value }
      delete nextDrafts[sourcePath]
      fileDrafts.value = nextDrafts
    }

    expandParentsForPath(newPath)
    syncEditorFiles()
    addNotification('info', `Перемещено: ${newPath}`)
  } catch (error: any) {
    addNotification('error', error?.message || 'Не удалось переместить файл')
  } finally {
    loadingUPD.value = false
  }
}

interface ImportedOsFile {
  relativePath: string
  file: File
}

const readDirectoryEntries = (reader: any): Promise<any[]> =>
    new Promise((resolve, reject) => {
      const all: any[] = []
      const readBatch = () => {
        reader.readEntries(
            (batch: any[]) => {
              if (!batch.length) resolve(all)
              else {
                all.push(...batch)
                readBatch()
              }
            },
            (err: any) => reject(err)
        )
      }
      readBatch()
    })

const collectEntryFiles = async (entry: any, prefix = ''): Promise<ImportedOsFile[]> => {
  if (!entry) return []
  if (entry.isFile) {
    const file: File = await new Promise((resolve, reject) => entry.file(resolve, reject))
    return [{ relativePath: prefix ? `${prefix}/${file.name}` : file.name, file }]
  }
  if (entry.isDirectory) {
    if (IGNORED_DIRS.has(entry.name)) return []
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name
    const entries = await readDirectoryEntries(entry.createReader())
    const nested = await Promise.all(entries.map(child => collectEntryFiles(child, nextPrefix)))
    return nested.flat()
  }
  return []
}

const extractDroppedOsFiles = async (dt: DataTransfer): Promise<ImportedOsFile[]> => {
  const items = Array.from(dt.items || [])
  const hasEntries = items.some(item => typeof (item as any).webkitGetAsEntry === 'function')
  if (hasEntries) {
    const entries = items.map(item => (item as any).webkitGetAsEntry?.()).filter(Boolean)
    const nested = await Promise.all(entries.map(entry => collectEntryFiles(entry, '')))
    const collected = nested.flat()
    if (collected.length) return collected
  }
  return Array.from(dt.files || []).map(file => ({
    relativePath: (file as any).webkitRelativePath || file.name,
    file
  }))
}

const importOsFiles = async (rawFiles: ImportedOsFile[], targetFolder = '') => {
  if (!rawFiles.length) return

  const cleanTarget = cleanPath(targetFolder)
  const readResults = await Promise.all(
      rawFiles.map(async (item) => {
        const rel = cleanPath(item.relativePath)
        const segments = rel.split('/').filter(Boolean)
        if (segments.some(s => IGNORED_DIRS.has(s))) return null
        const ext = getExtension(item.file.name)
        if (!SUPPORTED_EXTS.has(ext) || item.file.size > MAX_IMPORT_FILE_BYTES) return null
        try {
          const code = await item.file.text()
          const finalPath = cleanTarget ? `${cleanTarget}/${rel}` : rel
          return {
            name: ext === 'env' ? item.file.name : stripExtension(item.file.name),
            path: finalPath,
            format: ext as SupportedFormat,
            code,
            isServerFile: ext === 'env' || finalPath.startsWith('server/') || finalPath.includes('/server/')
          }
        } catch {
          return null
        }
      })
  )

  const accepted = readResults.filter((x): x is NonNullable<typeof x> => x !== null)
  const skipped = rawFiles.length - accepted.length

  if (!accepted.length) {
    addNotification('warning', 'Поддерживаются только файлы .vue, .ts, .js, .py, .json и .env (до 2 МБ)')
    return
  }

  if (!selectedModuleId.value) {
    const entryCandidates = accepted.filter(f => f.format !== 'json' && f.format !== 'env')
    const preferredEntry =
        entryCandidates.find(f => /^(index|main|app)$/i.test(f.name)) ||
        entryCandidates[0] ||
        null

    const shouldPopulateEntry = preferredEntry && (!formData.value.fileName.trim() || !isEntryDirty.value)
    let remaining = accepted

    if (shouldPopulateEntry && preferredEntry) {
      formData.value.format = preferredEntry.format as 'vue' | 'js' | 'ts' | 'py'
      formData.value.fileName = preferredEntry.name
      if (!formData.value.name.trim()) formData.value.name = preferredEntry.name
      formData.value.code = preferredEntry.code
      remaining = accepted.filter(f => f !== preferredEntry)
    }

    for (const f of remaining) {
      const existingIdx = moduleFiles.value.findIndex((m: any) => cleanPath(m.path) === f.path)
      const localObj = { ...f, _pendingLocal: true }
      if (existingIdx >= 0) moduleFiles.value.splice(existingIdx, 1, localObj)
      else moduleFiles.value.push(localObj)
      expandParentsForPath(f.path)
    }

    if (remaining.length) {
      openTab(remaining[0]!.path)
      addNotification('info', `Импортировано: ${accepted.length} файл(ов). Нажмите «Сохранить» для записи на сервер`)
    } else if (preferredEntry) {
      openTab(ENTRY_TAB_ID)
      addNotification('info', `Загружен основной файл: ${preferredEntry.name}.${preferredEntry.format}`)
    }

    syncEditorFiles()
    return
  }

  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) return

  importingFiles.value = true
  try {
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/files`, {
      method: 'POST',
      body: { action: 'bulk', files: accepted }
    })

    moduleFiles.value = res.files || []
    moduleService.invalidateModule(selectedModuleId.value)

    const nextDrafts = { ...fileDrafts.value }
    for (const f of accepted) {
      delete nextDrafts[f.path]
      expandParentsForPath(f.path)
    }
    fileDrafts.value = nextDrafts

    if (accepted[0]?.path) openTab(accepted[0].path)
    syncEditorFiles()
    addNotification('info', `Импортировано файлов: ${accepted.length}${skipped ? `, пропущено: ${skipped}` : ''}`)
    addLog('success', `Пакетный импорт файлов: ${accepted.length}`)
  } catch (error: any) {
    addNotification('error', error?.message || 'Ошибка при импорте файлов')
  } finally {
    importingFiles.value = false
  }
}

const onTargetDrop = async (targetFolder: string, e: DragEvent) => {
  e.preventDefault()
  e.stopPropagation()

  const internalSource = draggingFilePath.value || e.dataTransfer?.getData(INTERNAL_DND_MIME) || ''
  const dt = e.dataTransfer
  resetDndVisualState()

  if (internalSource) {
    await moveInternalFile(internalSource, targetFolder)
    return
  }

  if (dt) {
    const osFiles = await extractDroppedOsFiles(dt)
    if (osFiles.length) await importOsFiles(osFiles, targetFolder)
  }
}

const triggerFileUpload = () => {
  fileUploadInputRef.value?.click()
}

const handleManualFileUpload = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return
  await importOsFiles(
      files.map(file => ({ relativePath: (file as any).webkitRelativePath || file.name, file })),
      ''
  )
}

/* ───────────────────────── Меню и опции ───────────────────────── */

const availableParents = computed(() => {
  if (!selectedGroupId.value) return []
  const group = (locations.value || []).find((g: any) => (g.groupId || g.id) === selectedGroupId.value)
  if (!group) return []
  return (group.locations || group.items || []).filter((loc: any) => loc.id !== null && loc.type === 'folder')
})

const collectFolderItems = (items: any[], groupId: string, level = 0): any[] => {
  const result: any[] = []
  if (!items || !Array.isArray(items)) return result
  for (const item of items) {
    if (item.items && Array.isArray(item.items) && item.items.length > 0) {
      const indent = '  '.repeat(level)
      result.push({
        id: item.id || item._id,
        groupId,
        title: `${indent}${item.title.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '').trim()}`,
        level,
        type: 'folder'
      })
      result.push(...collectFolderItems(item.items, groupId, level + 1))
    }
  }
  return result
}

const parentLocationOptions = computed(() => {
  const options: { id: string | null; groupId: string | null; title: string; level: number; type: string }[] = [
    { id: null, groupId: null, title: 'Корень меню (верхний уровень)', level: 0, type: 'root' }
  ]
  for (const group of (tree.value || [])) {
    const gId = group.id || group.groupId || group._id
    if (gId && group.title) {
      const cleanGroupTitle = group.title.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '').trim()
      options.push({ id: gId, groupId: gId, title: `ГРУППА: ${cleanGroupTitle}`, level: 0, type: 'group' })
      if (group.items && group.items.length) options.push(...collectFolderItems(group.items, gId, 1))
    }
  }
  return options
})

/* ───────────────────────── Шаблоны кода ───────────────────────── */

const getPlaceholder = () => {
  if (formData.value.format === 'vue') {
    return `<script setup>
import { ref } from 'vue'

const message = ref('Привет из модуля MoloFlow!')
<\/script>

<template>
  <div class="module-card">
    <h2>{{ message }}</h2>
  </div>
</template>

<style scoped>
.module-card {
  padding: 16px;
  color: #fff;
}
</style>`
  }
  if (formData.value.format === 'py') {
    return `# Python-модуль
def main(context):
    name = context.get("name", "мир")
    print(f"Привет, {name}!")
    return {"greeting": f"Привет, {name}!"}
`
  }
  if (formData.value.format === 'ts') {
    return `// TypeScript module
export function main(): string {
  return 'Hello from TypeScript!'
}
`
  }
  return `// JavaScript module
export function main() {
  return 'Hello from JavaScript!'
}
`
}

const getFilePlaceholder = (format: string) => {
  if (format === 'vue') {
    return `<script setup>
// Вложенный компонент
<\/script>

<template>
  <div>
    <h3>Новый компонент</h3>
  </div>
</template>
`
  }
  if (format === 'py') return `def helper():\n    return True\n`
  if (format === 'json') return `{\n  \n}\n`
  if (format === 'env') return `# Переменные окружения модуля (process.env / os.environ)\nBOT_TOKEN=\nAPI_KEY=\n`
  return `export function helper() {\n  return true\n}\n`
}

const syncEditorFiles = () => {
  if (editorSyncTimer) clearTimeout(editorSyncTimer)
  editorSyncTimer = setTimeout(() => {
    updateMonacoFiles(editorFiles.value)
  }, 350)
}

/* ───────────────────────── Операции с модулем ───────────────────────── */

const selectModule = async (id: string | null) => {
  if (id === selectedModuleId.value) return
  selectedModuleId.value = id
  fileDrafts.value = {}
  virtualFolders.value = []
  openTabs.value = [ENTRY_TAB_ID]
  activeTabId.value = ENTRY_TAB_ID

  if (!id) {
    modulesStore.resetForm()
    formData.value.icon = 'it'
    formData.value.code = getPlaceholder()
    savedEntryCode.value = formData.value.code
    expandedFolders.value = new Set()
    syncEditorFiles()
    return
  }

  const entId = appStore.getEnterpriseId()
  if (!entId) return

  loadingFiles.value = true
  try {
    const full: any = await moduleService.fetchFullModuleData(id, entId)
    if (full) {
      formData.value = {
        name: full.name || '',
        fileName: full.fileName || '',
        description: full.description || '',
        icon: full.icon || full.sticker || 'it',
        format: full.format || 'vue',
        code: full.code || getPlaceholder(),
        isPublic: full.isPublic || false,
        tags: full.tags || [],
        previewImage: full.previewImage || null,
        dependencies: full.dependencies || {},
        devDependencies: full.devDependencies || {},
        serverEntry: full.serverEntry || '',
        composables: full.composables || []
      }
      tagsInput.value = (full.tags || []).join(', ')
      composablesInput.value = (full.composables || []).join(', ')
      moduleFiles.value = full.files || []
      savedEntryCode.value = formData.value.code
      expandAllFolders()
    }
  } finally {
    loadingFiles.value = false
  }

  syncEditorFiles()
}

const saveSubfile = async (path: string, silent = false) => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!selectedModuleId.value || !enterpriseId) {
    addNotification('error', 'Сначала сохраните сам модуль')
    return false
  }
  const file = getSubfileByPath(path)
  if (!file) return false

  const nextCode = path in fileDrafts.value ? fileDrafts.value[path]! : (file.code || '')
  const isNewLocal = Boolean(file._pendingLocal)
  savingSubfile.value = true
  try {
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/files`, {
      method: 'POST',
      body: {
        action: isNewLocal ? 'add' : 'update',
        oldPath: isNewLocal ? undefined : path,
        file: {
          name: file.name,
          path: file.path,
          format: file.format,
          code: nextCode,
          isServerFile: Boolean(file.isServerFile)
        }
      }
    })

    if (Array.isArray(res?.files)) {
      moduleFiles.value = res.files
    } else {
      file.code = nextCode
      delete file._pendingLocal
    }

    const nextDrafts = { ...fileDrafts.value }
    delete nextDrafts[path]
    fileDrafts.value = nextDrafts

    moduleService.invalidateModule(selectedModuleId.value)
    if (!silent) addNotification('info', `Файл ${path} сохранён`)
    syncEditorFiles()
    return true
  } catch (error: any) {
    addNotification('error', error?.message || `Ошибка сохранения ${path}`)
    return false
  } finally {
    savingSubfile.value = false
  }
}

const saveModule = async () => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) {
    addNotification('error', 'ID предприятия не найден')
    return
  }
  if (!formData.value.name) {
    addNotification('error', 'Введите название модуля')
    return
  }
  if (!formData.value.fileName) {
    addNotification('error', 'Введите имя файла')
    return
  }
  loading.value = true
  try {
    const mergedFiles = liveModuleFiles.value.map((f: any) => ({
      name: f.name,
      path: f.path,
      format: f.format,
      code: f.code ?? '',
      isServerFile: Boolean(f.isServerFile),
      ...(f.createdAt ? { createdAt: f.createdAt } : {})
    }))

    const payload = {
      ...formData.value,
      icon: formData.value.icon || 'it',
      code: formData.value.code || getPlaceholder(),
      files: mergedFiles,
      createdBy: currentUser.value
    }

    const url = isEditing.value && selectedModuleId.value
        ? `/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}`
        : `/api/enterprises/${enterpriseId}/dynamicModules`

    const response: any = await apiFetch(url, {
      method: isEditing.value ? 'PUT' : 'POST',
      body: payload
    })

    const savedMod = response.module || response
    savedEntryCode.value = payload.code
    fileDrafts.value = {}
    moduleFiles.value = Array.isArray(savedMod?.files) ? savedMod.files : mergedFiles

    if (savedMod?._id) {
      const id = String(savedMod._id)
      selectedModuleId.value = id
      modulesStore.upsertEnterpriseModule(savedMod)
      moduleCache.setRawData(id, savedMod)
    }

    addLog('success', 'Модуль успешно сохранён!')
    addNotification('info', isEditing.value ? 'Проект обновлён' : 'Модуль создан')
    emit('saved', savedMod)
  } catch (error: any) {
    addNotification('error', error?.data?.message || error?.message || 'Ошибка сохранения модуля')
  } finally {
    loading.value = false
  }
}

const handleEditorSave = async () => {
  if (activeTabId.value === ENTRY_TAB_ID) await saveModule()
  else if (activeTabId.value !== DEPS_TAB_ID) await saveSubfile(activeTabId.value)
}

/* ───────────────────────── Операции с файлами и папками ───────────────────────── */

const normalizePath = (name: string, pathInput: string, format: string) => {
  let basePath = cleanPath(pathInput || name)
  if (format === 'env') {
    if (!basePath || basePath.endsWith('/')) return `${basePath}.env`
    const lastSlash = basePath.lastIndexOf('/')
    const dir = lastSlash >= 0 ? basePath.slice(0, lastSlash + 1) : ''
    const file = lastSlash >= 0 ? basePath.slice(lastSlash + 1) : basePath
    const lower = file.toLowerCase()
    if (lower === 'env' || lower === '.env') return `${dir}.env`
    if (lower.startsWith('.env.') || lower.endsWith('.env')) return `${dir}${file}`
    return `${dir}.env.${file.replace(/^\.+/, '')}`
  }
  if (basePath.endsWith('/')) basePath += name.trim()
  if (!basePath.match(/\.[a-z0-9]+$/i)) basePath += `.${format}`
  return basePath
}

const openCreateFileModal = (folderPrefix = '') => {
  const cleanPrefix = cleanPath(folderPrefix)
  fileForm.value = {
    name: '',
    path: cleanPrefix ? `${cleanPrefix}/` : '',
    format: formData.value.format === 'py' ? 'py' : 'vue',
    isServer: cleanPrefix === 'server' || cleanPrefix.startsWith('server/')
  }
  editingFilePath.value = null
  showFileModal.value = true
}

const openOrCreateEnvFile = () => {
  const existing = moduleFiles.value.find((f: any) => {
    const p = cleanPath(f.path || f.name || '').toLowerCase()
    const base = p.split('/').pop() || p
    return f.format === 'env' || base === '.env' || base.startsWith('.env.') || base.endsWith('.env')
  })
  if (existing) {
    openTab(existing.path)
    return
  }
  fileForm.value = {
    name: '.env',
    path: '.env',
    format: 'env',
    isServer: true
  }
  editingFilePath.value = null
  showFileModal.value = true
}

const openEditFileMetaModal = (file: any) => {
  fileForm.value = {
    name: file.name || '',
    path: file.path || '',
    format: file.format || 'vue',
    isServer: Boolean(file.isServerFile)
  }
  editingFilePath.value = file.path || null
  showFileModal.value = true
}

const closeFileModal = () => {
  showFileModal.value = false
  editingFilePath.value = null
}

watch(() => fileForm.value.name, (newName, oldName) => {
  if (editingFilePath.value) return
  const current = fileForm.value.path
  if (!current || current.endsWith('/') || current === oldName || current.endsWith(`/${oldName}`)) {
    const dir = current.includes('/') ? current.slice(0, current.lastIndexOf('/') + 1) : ''
    fileForm.value.path = `${dir}${newName.trim()}`
  }
})

watch(() => fileForm.value.format, (fmt) => {
  if (editingFilePath.value || fmt !== 'env') return
  if (!fileForm.value.name.trim()) fileForm.value.name = '.env'
  if (!fileForm.value.path.trim()) fileForm.value.path = '.env'
  fileForm.value.isServer = true
})

const submitFileModal = async () => {
  const rawName = fileForm.value.name.trim()
  if (!rawName) {
    addNotification('warning', 'Введите имя файла')
    return
  }

  const filePath = normalizePath(rawName, fileForm.value.path, fileForm.value.format)
  const oldPath = editingFilePath.value

  let code = getFilePlaceholder(fileForm.value.format)
  if (oldPath) {
    const existing = getSubfileByPath(oldPath)
    code = oldPath in fileDrafts.value ? fileDrafts.value[oldPath]! : (existing?.code ?? code)
  }

  const fileData = {
    name: rawName,
    path: filePath,
    format: fileForm.value.format,
    code,
    isServerFile: fileForm.value.isServer
  }

  if (!selectedModuleId.value) {
    if (oldPath) {
      const idx = moduleFiles.value.findIndex((f: any) => f.path === oldPath)
      if (idx >= 0) moduleFiles.value.splice(idx, 1, { ...fileData, _pendingLocal: true })
      if (oldPath !== filePath) {
        openTabs.value = openTabs.value.map(t => (t === oldPath ? filePath : t))
        if (activeTabId.value === oldPath) activeTabId.value = filePath
      }
    } else {
      moduleFiles.value.push({ ...fileData, _pendingLocal: true })
    }
    expandParentsForPath(filePath)
    closeFileModal()
    openTab(filePath)
    syncEditorFiles()
    return
  }

  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) return

  try {
    loadingUPD.value = true
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/files`, {
      method: 'POST',
      body: {
        action: oldPath ? 'update' : 'add',
        file: fileData,
        oldPath: oldPath || undefined
      }
    })

    moduleFiles.value = res.files || []
    moduleService.invalidateModule(selectedModuleId.value)
    expandParentsForPath(filePath)

    if (oldPath && oldPath !== filePath) {
      openTabs.value = openTabs.value.map(t => (t === oldPath ? filePath : t))
      if (activeTabId.value === oldPath) activeTabId.value = filePath
      if (oldPath in fileDrafts.value) {
        const nextDrafts = { ...fileDrafts.value }
        delete nextDrafts[oldPath]
        fileDrafts.value = nextDrafts
      }
    }

    closeFileModal()
    openTab(filePath)
    syncEditorFiles()
    addNotification('info', oldPath ? 'Файл обновлён' : `Создан файл ${filePath}`)
  } catch (error: any) {
    addNotification('error', error?.message || 'Ошибка сохранения файла')
  } finally {
    loadingUPD.value = false
  }
}

const openCreateFolderModal = (parentPrefix = '') => {
  const cleanPrefix = cleanPath(parentPrefix)
  newFolderPath.value = cleanPrefix ? `${cleanPrefix}/` : ''
  showFolderModal.value = true
}

const submitCreateFolder = () => {
  const folder = cleanPath(newFolderPath.value)
  if (!folder) {
    addNotification('warning', 'Введите имя папки')
    return
  }
  if (!virtualFolders.value.includes(folder)) virtualFolders.value = [...virtualFolders.value, folder]
  expandParentsForPath(folder, true)
  showFolderModal.value = false
  newFolderPath.value = ''
}

const requestDeleteFile = (filePath: string) => {
  pendingDeleteFilePath.value = filePath
  showDeleteFileConfirm.value = true
}

const confirmDeleteFile = async () => {
  const filePath = pendingDeleteFilePath.value
  showDeleteFileConfirm.value = false
  pendingDeleteFilePath.value = null
  if (!filePath) return

  const target = getSubfileByPath(filePath)
  if (!selectedModuleId.value || target?._pendingLocal) {
    moduleFiles.value = moduleFiles.value.filter((f: any) => f.path !== filePath)
    closeTab(filePath)
    syncEditorFiles()
    return
  }

  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) return
  try {
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/files`, {
      method: 'POST',
      body: { action: 'delete', file: { path: filePath } }
    })
    closeTab(filePath)
    if (filePath in fileDrafts.value) {
      const nextDrafts = { ...fileDrafts.value }
      delete nextDrafts[filePath]
      fileDrafts.value = nextDrafts
    }
    moduleFiles.value = res.files || moduleFiles.value.filter((f: any) => f.path !== filePath)
    moduleService.invalidateModule(selectedModuleId.value)
    syncEditorFiles()
    addNotification('info', 'Файл удалён')
  } catch {
    addNotification('error', 'Ошибка удаления файла')
  }
}

/* ───────────────────────── Зависимости и кеш ───────────────────────── */

const addDependency = async () => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!newDepName.value || !selectedModuleId.value || !enterpriseId) return

  loadingDEP.value = true
  try {
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/dependencies`, {
      method: 'POST',
      body: {
        action: 'add',
        packageName: newDepName.value,
        version: newDepVersion.value || 'latest',
        packageType: activeDepTab.value
      }
    })

    if (formData.value.format === 'py') {
      await apiFetch('/api/pip/install', {
        method: 'POST',
        body: { moduleId: selectedModuleId.value, enterpriseId }
      })
    }

    if (activeDepTab.value === 'devDependencies') {
      formData.value.devDependencies = res.devDependencies || {}
    } else {
      formData.value.dependencies = res.dependencies || {}
    }
    moduleService.invalidateModule(selectedModuleId.value)
    addNotification('info', `Пакет ${newDepName.value} успешно установлен!`)
    newDepName.value = ''
    newDepVersion.value = ''
  } catch (error: any) {
    addNotification('error', error?.data?.message || error?.message || 'Ошибка установки пакета')
  } finally {
    loadingDEP.value = false
  }
}

const removeDependency = async (packageName: string) => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!selectedModuleId.value || !enterpriseId) return
  try {
    const res: any = await apiFetch(`/api/enterprises/${enterpriseId}/dynamicModules/${selectedModuleId.value}/dependencies`, {
      method: 'POST',
      body: { action: 'remove', packageName, packageType: activeDepTab.value }
    })
    if (activeDepTab.value === 'devDependencies') {
      formData.value.devDependencies = res.devDependencies || {}
    } else {
      formData.value.dependencies = res.dependencies || {}
    }
    moduleService.invalidateModule(selectedModuleId.value)
    addNotification('info', 'Зависимость удалена')
  } catch {
    addNotification('error', 'Ошибка удаления зависимости')
  }
}

const clearModuleCache = async () => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!selectedModuleId.value || !enterpriseId) return
  try {
    clearingCache.value = true
    const endpoint = formData.value.format === 'py' ? '/api/pip/install' : '/api/npm/install'
    await apiFetch(endpoint, {
      method: 'POST',
      body: { moduleId: selectedModuleId.value, enterpriseId, forceReinstall: true }
    })
    moduleService.invalidateModule(selectedModuleId.value)
    addNotification('info', formData.value.format === 'py' ? 'Кеш pip обновлён' : 'Кеш npm очищен')
  } catch (error: any) {
    addNotification('error', error?.data?.message || error?.message || 'Ошибка очистки кеша')
  } finally {
    clearingCache.value = false
  }
}

/* ───────────────────────── Меню и превью ───────────────────────── */

function openCreateLocationModal() {
  modalLocationForm.value = {
    title: '',
    placeName: '',
    icon: 'folder',
    type: 'menu',
    order: 0,
    requiredRole: ['Управляющий'],
    parentId: null
  }
  menuLocationModalOpen.value = true
}

async function handleSaveLocation() {
  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) {
    addNotification('error', 'Предприятие не выбрано')
    return
  }
  if (!modalLocationForm.value.title.trim() || !modalLocationForm.value.placeName.trim()) {
    addNotification('warning', 'Заполните название места и ключ маршрута')
    return
  }
  try {
    creating.value = true
    const parentId = modalLocationForm.value.parentId
    const selectedOption = parentLocationOptions.value.find(opt => opt.id === parentId)
    const groupId = selectedOption?.groupId
    let createdId = ''

    if (parentId && groupId) {
      const res: any = await apiFetch('/api/menu', {
        method: 'POST',
        body: {
          enterpriseId,
          action: 'addItem',
          groupId,
          parentId,
          title: modalLocationForm.value.title,
          placeName: modalLocationForm.value.placeName,
          icon: modalLocationForm.value.icon || 'folder',
          type: modalLocationForm.value.type === 'menu' ? 'folder' : 'item',
          order: modalLocationForm.value.order,
          requiredRole: modalLocationForm.value.requiredRole
        }
      })
      createdId = res?.item?.id || res?.id || ''
      addNotification('info', 'Вложенная папка создана')
    } else {
      const res: any = await apiFetch('/api/menu', {
        method: 'POST',
        body: {
          enterpriseId,
          action: 'createGroup',
          title: modalLocationForm.value.title,
          placeName: modalLocationForm.value.placeName,
          icon: modalLocationForm.value.icon || 'folder',
          type: modalLocationForm.value.type,
          order: modalLocationForm.value.order,
          requiredRole: ['Управляющий']
        }
      })
      createdId = res?.group?.groupId || res?.group?._id || res?.groupId || res?._id || ''
      addNotification('info', 'Новая группа меню создана')
    }

    await menuStore.loadTree(enterpriseId, true)

    if (groupId) {
      selectedGroupId.value = groupId
      selectedParentId.value = createdId || null
    } else if (createdId) {
      selectedGroupId.value = createdId
      selectedParentId.value = null
    }

    window.dispatchEvent(new CustomEvent('modules-updated'))
    menuLocationModalOpen.value = false
  } catch (error: any) {
    addNotification('error', error?.data?.message || error?.message || 'Ошибка создания места')
  } finally {
    creating.value = false
  }
}

const addModuleToMenu = async () => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!selectedGroupId.value || !enterpriseId) {
    addNotification('warning', 'Выберите группу меню')
    return
  }
  let moduleId = selectedModuleId.value
  if (!moduleId) {
    await saveModule()
    moduleId = selectedModuleId.value
  }
  if (!moduleId) return
  const mod = modules.value.find((m: any) => m._id === moduleId)
  if (!mod) {
    addNotification('warning', 'Модуль ещё не виден в списке. Приватные модули в меню пока не добавляются')
    return
  }
  try {
    adding.value = true
    await menuStore.addModuleToMenu(
        { ...mod, icon: formData.value.icon || mod.icon || 'it' },
        selectedGroupId.value,
        selectedParentId.value,
        enterpriseId
    )
    addNotification('info', 'Модуль добавлен в меню')
    menuStore.selectedGroupId = ''
    menuStore.selectedParentId = null
    window.dispatchEvent(new CustomEvent('modules-updated'))
  } catch {
    addNotification('error', 'Модуль не добавлен в меню')
  } finally {
    adding.value = false
  }
}

const openPreview = () => {
  previewWindowId.value = openPreviewWindow(formData.value.fileName, {
    moduleName: formData.value.name,
    code: formData.value.code,
    files: liveModuleFiles.value,
    dependencies: formData.value.dependencies,
    devDependencies: formData.value.devDependencies,
    moduleId: selectedModuleId.value
  })
}

const handleImageUpload = (event: Event) => {
  const input = event.target as HTMLInputElement
  if (!input.files?.[0]) return
  const reader = new FileReader()
  reader.onload = e => {
    formData.value.previewImage = e.target?.result as string
  }
  reader.readAsDataURL(input.files[0])
}

const removePreview = () => {
  formData.value.previewImage = null
}

const handleDeleteModule = async () => {
  const enterpriseId = appStore.getEnterpriseId()
  if (!selectedModuleId.value || !enterpriseId) return
  const deletedId = selectedModuleId.value
  isDeletingModule.value = true
  try {
    await modulesStore.deleteModule(enterpriseId, deletedId)
    moduleService.invalidateModule(deletedId)
    await menuStore.loadTree(enterpriseId, true)
    window.dispatchEvent(new CustomEvent('modules-updated'))

    openTabs.value = [ENTRY_TAB_ID]
    activeTabId.value = ENTRY_TAB_ID
    fileDrafts.value = {}
    virtualFolders.value = []

    addNotification('info', 'Модуль успешно удалён')
    addLog('success', `Модуль "${formData.value.name}" удалён`)
    showDeleteConfirm.value = false
  } catch (error: any) {
    addNotification('error', error?.data?.message || error?.message || 'Ошибка удаления модуля')
  } finally {
    isDeletingModule.value = false
  }
}

/* ───────────────────────── Watchers и Lifecycle ───────────────────────── */

watch(tagsInput, value => {
  formData.value.tags = value.split(',').map(v => v.trim()).filter(Boolean)
})

watch(composablesInput, value => {
  formData.value.composables = value.split(',').map(v => v.trim()).filter(Boolean)
})

watch(() => formData.value.format, () => {
  if (!isEditing.value && !isEntryDirty.value) {
    formData.value.code = getPlaceholder()
    savedEntryCode.value = formData.value.code
  }
})

watch(selectedGroupId, () => {
  selectedParentId.value = null
})

watch(() => formData.value.code, code => {
  if (!previewWindowId.value) return
  updateWindowData(previewWindowId.value, {
    moduleName: formData.value.name,
    code,
    isEditing: isEditing.value,
    _updated: Date.now()
  })
})

watch(liveModuleFiles, files => {
  syncEditorFiles()
  if (!previewWindowId.value) return
  updateWindowData(previewWindowId.value, { files })
}, { deep: true })

watch([showExplorer, showInspector], () => {
  nextTick(() => monacoEditorRef.value?.layout?.())
})

onMounted(async () => {
  if (import.meta.client) {
    const savedExp = Number(localStorage.getItem(LS_EXPLORER_W))
    const savedIns = Number(localStorage.getItem(LS_INSPECTOR_W))
    if (savedExp >= 175 && savedExp <= 460) explorerWidth.value = savedExp
    if (savedIns >= 230 && savedIns <= 460) inspectorWidth.value = savedIns
  }

  const enterpriseId = appStore.getEnterpriseId()
  if (!enterpriseId) return

  await Promise.all([
    modulesStore.loadEnterpriseModules(enterpriseId, false, { prefetch: false }),
    menuStore.loadTree(enterpriseId),
    menuStore.loadLocations(enterpriseId),
    props.initialModuleId ? selectModule(props.initialModuleId) : Promise.resolve()
  ])

  if (!props.initialModuleId) {
    modulesStore.resetForm()
    formData.value.icon = 'it'
    formData.value.code = getPlaceholder()
    savedEntryCode.value = formData.value.code
  }
})

onUnmounted(() => {
  clearHoverExpand()
  if (editorSyncTimer) clearTimeout(editorSyncTimer)
  window.removeEventListener('mousemove', onResizeMove)
  window.removeEventListener('mouseup', stopResize)
  if (previewWindowId.value) {
    closeWindow(previewWindowId.value)
    previewWindowId.value = null
  }
})
</script>

<template>
  <div
      class="creator-workspace"
      :class="{ 'is-resizing': Boolean(resizingSide) }"
      @dragover="onWorkspaceDragOver"
      @dragleave="onWorkspaceDragLeave"
      @drop="onTargetDrop(dropTargetFolder || '', $event)"
  >
    <input
        ref="fileUploadInputRef"
        type="file"
        multiple
        accept=".vue,.ts,.js,.py,.json,.env"
        class="hidden-file-input"
        @change="handleManualFileUpload"
    />

    <header class="top-nav-bar">
      <div class="nav-left">
        <UIMoloButton
            class="small icon-sq"
            :class="showExplorer ? 'confirm' : 'action'"
            title="Показать / скрыть дерево проекта"
            @click="showExplorer = !showExplorer"
        >
          <UIMoloSticker name="sidebar" :size="14" />
        </UIMoloButton>

        <div class="badge-title">
          <UIMoloSticker :name="formData.icon || 'it'" :size="15" glow />
          <span>{{ isEditing ? formData.name || 'Модуль' : 'Новый модуль' }}</span>
        </div>

        <section class="btn-group">
          <UIMoloButton
              class="small"
              :class="selectedModuleId ? 'default' : 'confirm'"
              @click="selectModule(null)"
          >
            <UIMoloSticker name="plus" :size="13" />
            Создать
          </UIMoloButton>

          <UIMoloButton
              v-if="formData.format === 'vue'"
              class="small confirm"
              title="Запустить просмотр компонента"
              @click="openPreview"
          >
            <UIMoloSticker name="play" :size="13" />
            Запуск
          </UIMoloButton>

          <UIMoloButton
              v-else-if="formData.format === 'py'"
              class="small confirm"
              title="Запустить Python-код"
              @click="runPython"
          >
            <UIMoloSticker name="play" :size="13" />
            Запуск
          </UIMoloButton>
        </section>
      </div>

      <div class="nav-right">
        <div class="select-wrap">
          <UIMoloSelect
              compact
              :model-value="selectedModuleId"
              :disabled="!modules || modules.length === 0 ? 'Нет модулей' : 'Выбрать модуль...'"
              :parent="modules"
              children="name"
              valueKey="_id"
              @update:model-value="selectModule"
          />
        </div>

        <section class="btn-group">
          <UIMoloButton
              v-if="selectedModuleId && appStore.getEnterpriseId()"
              class="small action"
              :loading="clearingCache"
              title="Сбросить кеш скомпилированного кода"
              @click="clearModuleCache"
          >
            <UIMoloSticker v-if="!clearingCache" name="cpu" :size="13" />
            Кеш
          </UIMoloButton>

          <UIMoloButton
              v-if="selectedModuleId"
              class="small close icon-sq"
              :loading="isDeletingModule"
              title="Удалить модуль"
              @click="showDeleteConfirm = true"
          >
            <UIMoloSticker v-if="!isDeletingModule" name="trash" :size="13" />
          </UIMoloButton>

          <UIMoloButton
              class="small confirm save-btn"
              :loading="loading"
              @click="saveModule"
          >
            <UIMoloSticker v-if="!loading" :name="isEditing ? 'upload' : 'production'" :size="13" />
            <span>{{ isEditing ? 'Обновить' : 'Сохранить' }}</span>
            <span v-if="dirtySubfilesCount > 0" class="dirty-badge">+{{ dirtySubfilesCount }}</span>
          </UIMoloButton>
        </section>

        <UIMoloButton
            class="small icon-sq"
            :class="showInspector ? 'confirm' : 'action'"
            title="Показать / скрыть параметры модуля"
            @click="showInspector = !showInspector"
        >
          <UIMoloSticker name="settings" :size="14" />
        </UIMoloButton>
      </div>
    </header>

    <main class="ide-layout">
      <aside
          v-show="showExplorer"
          class="explorer-pane"
          :class="{ 'drop-root-active': dropTargetFolder === '' }"
          :style="{ width: `${explorerWidth}px` }"
          @dragover="onRootDragOver"
          @drop="onTargetDrop('', $event)"
      >
        <div class="explorer-header">
          <span class="explorer-title">ПРОЕКТ</span>
          <div class="explorer-toolbar">
            <UIMoloButton
                class="small transparent micro-btn"
                title="Импортировать файлы (.vue, .ts, .js, .py, .json, .env)"
                :loading="importingFiles"
                @click="triggerFileUpload"
            >
              <UIMoloSticker v-if="!importingFiles" name="upload" :size="12" />
            </UIMoloButton>

            <UIMoloButton
                class="small transparent micro-btn"
                title="Открыть или создать .env"
                @click="openOrCreateEnvFile"
            >
              <span style="font-size: 10px; font-weight: 700; font-family: monospace;">.env</span>
            </UIMoloButton>

            <UIMoloButton
                class="small transparent micro-btn"
                title="Новый файл"
                @click="openCreateFileModal('')"
            >
              <UIMoloSticker name="file-plus" :size="13" />
            </UIMoloButton>

            <UIMoloButton
                class="small transparent micro-btn"
                title="Новая папка"
                @click="openCreateFolderModal('')"
            >
              <UIMoloSticker name="folder" :size="12" />
            </UIMoloButton>

            <UIMoloButton
                v-if="hasAnyFolders"
                class="small transparent micro-btn"
                :title="allFoldersExpanded ? 'Свернуть все папки' : 'Развернуть все папки'"
                @click="allFoldersExpanded ? collapseAllFolders() : expandAllFolders()"
            >
              <UIMoloSticker :name="allFoldersExpanded ? 'up' : 'down'" :size="12" />
            </UIMoloButton>
          </div>
        </div>

        <div v-if="moduleFiles.length > 3" class="explorer-search">
          <UIMoloInput
              v-model="treeSearch"
              compact
              placeholder="Фильтр файлов..."
          />
          <UIMoloButton
              v-if="treeSearch"
              class="small transparent micro-btn search-clear-btn"
              title="Очистить фильтр"
              @click="treeSearch = ''"
          >
            <UIMoloSticker name="x" :size="11" />
          </UIMoloButton>
        </div>

        <div class="explorer-tree-scroll">
          <div
              class="project-root-row"
              :class="{ 'drop-target': dropTargetFolder === '' && Boolean(draggingFilePath) }"
              @dragover.stop="onRootDragOver"
              @drop.stop="onTargetDrop('', $event)"
          >
            <UIMoloSticker name="down" :size="11" class="root-chevron" />
            <span class="root-name" :title="formData.fileName || formData.name">
              {{ formData.fileName || formData.name || 'new-module' }}
            </span>
          </div>

          <div v-if="loadingFiles || importingFiles" class="explorer-loader">
            <UIMoloLoaders wndLoader />
          </div>

          <div v-else class="tree-list">
            <div
                class="tree-row entry-row"
                :class="{ active: activeTabId === ENTRY_TAB_ID }"
                :title="formData.name ? `${formData.name} (${entryFileName})` : entryFileName"
                @click="openTab(ENTRY_TAB_ID)"
            >
              <img
                  v-if="getFileIcon(formData.format)"
                  :src="getFileIcon(formData.format)!"
                  class="tree-ext-icon"
                  alt=""
              />
              <span class="tree-label-group">
                <span class="tree-label">{{ entryFileName }}</span>
                <span
                    v-if="getDistinctTitle(formData.name, entryFileName)"
                    class="tree-sub-label"
                >
                  {{ formData.name }}
                </span>
              </span>
              <span v-if="isEntryDirty" class="dirty-dot" title="Не сохранено" />
              <span class="node-pill entry">entry</span>
            </div>

            <template v-for="node in projectTreeNodes" :key="node.id">
              <div
                  v-if="node.kind === 'folder'"
                  class="tree-row folder-row"
                  :class="{ 'drop-target': dropTargetFolder === node.path }"
                  :style="{ paddingLeft: `${node.depth * 14 + 10}px` }"
                  @click="toggleFolder(node.path)"
                  @dragover="onFolderDragOver(node.path, $event)"
                  @drop="onTargetDrop(node.path, $event)"
              >
                <UIMoloSticker
                    name="right"
                    :size="11"
                    class="folder-chevron"
                    :class="{ open: node.isExpanded }"
                />
                <UIMoloSticker
                    :name="node.isExpanded ? 'folder-open' : 'folder'"
                    :size="13"
                    class="folder-sticker"
                />
                <span class="tree-label">{{ node.name }}</span>
                <span v-if="node.fileCount > 0" class="folder-count">{{ node.fileCount }}</span>

                <div class="row-actions">
                  <UIMoloButton
                      class="small transparent micro-btn"
                      title="Создать файл в этой папке"
                      @click="openCreateFileModal(node.path)"
                  >
                    <UIMoloSticker name="file-plus" :size="11" />
                  </UIMoloButton>
                  <UIMoloButton
                      class="small transparent micro-btn"
                      title="Создать подпапку"
                      @click="openCreateFolderModal(node.path)"
                  >
                    <UIMoloSticker name="folder" :size="11" />
                  </UIMoloButton>
                </div>
              </div>

              <div
                  v-else
                  class="tree-row file-row"
                  :class="{
                    active: activeTabId === node.path,
                    dragging: draggingFilePath === node.path
                  }"
                  :style="{ paddingLeft: `${node.depth * 14 + 24}px` }"
                  :title="node.title ? `${node.title} (${node.path})` : node.path"
                  draggable="true"
                  @click="openTab(node.path)"
                  @dragstart="onTreeFileDragStart(node.path, $event)"
                  @dragend="onTreeFileDragEnd"
              >
                <img
                    v-if="getFileIcon(node.format)"
                    :src="getFileIcon(node.format)!"
                    class="tree-ext-icon"
                    alt=""
                />
                <UIMoloSticker v-else name="dev-json" :size="13" class="json-sticker" />

                <span class="tree-label-group">
                  <span class="tree-label">{{ node.name }}</span>
                  <span v-if="node.title" class="tree-sub-label">{{ node.title }}</span>
                </span>

                <span v-if="isSubfileDirty(node.path)" class="dirty-dot" title="Не сохранено" />
                <span v-if="node.isServerFile" class="node-pill server">srv</span>

                <div class="row-actions">
                  <UIMoloButton
                      class="small transparent micro-btn"
                      title="Переименовать / путь"
                      @click="openEditFileMetaModal(node.file)"
                  >
                    <UIMoloSticker name="edit" :size="11" />
                  </UIMoloButton>
                  <UIMoloButton
                      class="small transparent micro-btn danger-micro"
                      title="Удалить файл"
                      @click="requestDeleteFile(node.path)"
                  >
                    <UIMoloSticker name="trash" :size="11" />
                  </UIMoloButton>
                </div>
              </div>
            </template>

            <div class="explorer-drop-wrap">
              <UIMoloButton
                  class="small action full drop-upload-btn"
                  title="Выбрать файлы с компьютера или перетащить сюда"
                  @click="triggerFileUpload"
              >
                <UIMoloSticker name="upload" :size="12" />
                <span>Импорт .vue / .ts / .js / .py</span>
              </UIMoloButton>
            </div>

            <div class="tree-divider" />

            <div
                class="tree-row deps-row"
                :class="{ active: activeTabId === DEPS_TAB_ID }"
                @click="openTab(DEPS_TAB_ID)"
            >
              <UIMoloSticker name="package" :size="13" class="deps-sticker" />
              <span class="tree-label">{{ depsFileName }}</span>
              <span class="folder-count">{{ totalDepsCount }}</span>
            </div>
          </div>
        </div>
      </aside>

      <div
          v-show="showExplorer"
          class="pane-resizer"
          :class="{ active: resizingSide === 'explorer' }"
          title="Потяните для изменения ширины (двойной клик — сброс)"
          @mousedown="startResize('explorer', $event)"
          @dblclick="resetPaneWidth('explorer')"
      />

      <section class="editor-pane">
        <div class="ide-tab-bar">
          <div class="tabs-scroll" role="tablist">
            <div
                v-for="tabId in openTabs"
                :key="tabId"
                role="tab"
                :aria-selected="activeTabId === tabId"
                class="ide-tab"
                :class="{ active: activeTabId === tabId }"
                @click="activeTabId = tabId"
                @mousedown.middle.prevent="closeTab(tabId)"
            >
              <UIMoloSticker
                  v-if="getTabMeta(tabId).isDeps"
                  name="package"
                  :size="12"
                  class="deps-sticker"
              />
              <img
                  v-else-if="getFileIcon(getTabMeta(tabId).format)"
                  :src="getFileIcon(getTabMeta(tabId).format)!"
                  class="tab-ext-icon"
                  alt=""
              />
              <UIMoloSticker v-else name="dev-json" :size="12" class="json-sticker" />

              <span class="tab-title">{{ getTabMeta(tabId).title }}</span>
              <span v-if="getTabMeta(tabId).isServer" class="node-pill server mini">srv</span>
              <span v-if="isTabDirty(tabId)" class="dirty-dot" />

              <UIMoloButton
                  v-if="getTabMeta(tabId).closable"
                  class="small transparent micro-btn tab-close-btn"
                  title="Закрыть вкладку"
                  @click="closeTab(tabId)"
              >
                <UIMoloSticker name="x" :size="10" />
              </UIMoloButton>
            </div>
          </div>

          <div
              v-if="activeSubfile && isSubfileDirty(activeSubfile.path) && selectedModuleId"
              class="tab-bar-right"
          >
            <UIMoloButton
                class="small confirm"
                :loading="savingSubfile"
                title="Сохранить текущий файл (Ctrl+S)"
                @click="saveSubfile(activeSubfile.path)"
            >
              <UIMoloSticker v-if="!savingSubfile" name="save" :size="12" />
              Сохранить файл
            </UIMoloButton>
          </div>
        </div>

        <div class="breadcrumbs-bar">
          <div class="breadcrumbs-trail">
            <template v-for="(crumb, idx) in activeBreadcrumbs" :key="idx">
              <UIMoloSticker v-if="idx > 0" name="right" :size="10" class="crumb-sep" />
              <span class="crumb-item" :class="{ current: idx === activeBreadcrumbs.length - 1 }">
                {{ crumb }}
              </span>
            </template>
          </div>

          <div v-if="activeSubfile" class="breadcrumbs-actions">
            <UIMoloButton
                class="small transparent crumb-action-btn"
                @click="openEditFileMetaModal(activeSubfile)"
            >
              <UIMoloSticker name="edit" :size="11" />
              Свойства
            </UIMoloButton>
          </div>
        </div>

        <div class="tab-content-area">
          <div v-if="activeTabId !== DEPS_TAB_ID" class="monaco-full-height">
            <UIMoloMonaco
                ref="monacoEditorRef"
                :active-path="activeEditorPath"
                :initial-code="activeEditorCode"
                :language="activeEditorLanguage"
                :files="editorFiles"
                :module-id="selectedModuleId"
                :enterprise-id="appStore.getEnterpriseId()"
                :on-save="handleEditorSave"
                @update:code="handleActiveCodeChange"
            />
          </div>

          <div v-else class="deps-view-wrap">
            <div class="deps-container">
              <div class="deps-header-row">
                <div class="btn-group">
                  <UIMoloButton
                      class="small"
                      :class="activeDepTab === 'dependencies' ? 'confirm' : 'default'"
                      @click="activeDepTab = 'dependencies'"
                  >
                    dependencies
                  </UIMoloButton>
                  <UIMoloButton
                      class="small"
                      :class="activeDepTab === 'devDependencies' ? 'confirm' : 'default'"
                      @click="activeDepTab = 'devDependencies'"
                  >
                    devDependencies
                  </UIMoloButton>
                </div>

                <div class="dep-add-inline">
                  <UIMoloInput
                      v-model="newDepName"
                      compact
                      :placeholder="formData.format === 'py' ? 'Имя пакета (напр. numpy)' : 'Имя пакета (напр. lodash)'"
                  />
                  <UIMoloInput
                      v-model="newDepVersion"
                      compact
                      placeholder="Версия (latest)"
                  />
                  <UIMoloButton
                      class="small confirm icon-sq"
                      :disabled="!newDepName"
                      :loading="loadingDEP"
                      title="Установить пакет"
                      @click="addDependency"
                  >
                    <UIMoloSticker v-if="!loadingDEP" name="plus" :size="13" />
                  </UIMoloButton>
                </div>
              </div>

              <div class="dep-list-table">
                <div class="dep-row-head">
                  <span>Пакет</span>
                  <span>Версия</span>
                  <span />
                </div>

                <div v-for="(version, pkg) in currentDeps" :key="pkg" class="dep-row-item">
                  <span class="pkg-name">
                    <UIMoloSticker name="package" :size="13" class="pkg-sticker" />
                    {{ pkg }}
                  </span>
                  <span class="pkg-ver">{{ version }}</span>
                  <UIMoloButton
                      class="small transparent micro-btn danger-micro"
                      title="Удалить пакет"
                      @click="removeDependency(pkg as string)"
                  >
                    <UIMoloSticker name="x" :size="13" />
                  </UIMoloButton>
                </div>

                <div v-if="Object.keys(currentDeps).length === 0" class="subview-empty">
                  Нет установленных пакетов в этой секции
                </div>
              </div>
            </div>
          </div>

          <transition name="fade-overlay">
            <div v-if="isExternalDragOver" class="os-drop-overlay">
              <div class="os-drop-card">
                <UIMoloSticker name="upload" :size="26" glow />
                <strong>Отпустите файлы для импорта</strong>
                <span>
                  {{
                    dropTargetFolder
                        ? `В папку: ${dropTargetFolder}/`
                        : (selectedModuleId ? 'В корень проекта' : 'Загрузка в новый модуль')
                  }}
                </span>
                <small>.vue · .ts · .js · .py · .json (можно перетащить папку целиком)</small>
              </div>
            </div>
          </transition>
        </div>

        <div v-if="formData.format === 'py' && showPyConsole" class="py-console-dock">
          <UIMoloPythonConsole
              ref="pyConsoleRef"
              :code="formData.code"
              :file-name="formData.fileName"
              :files="liveModuleFiles"
              :dependencies="formData.dependencies"
              :module-name="formData.name || 'Python'"
          />
        </div>

        <footer class="ide-status-bar">
          <div class="status-left">
            <span class="status-sync">
              <UIMoloSticker
                  name="dot"
                  :size="8"
                  :color="isEntryDirty || dirtySubfilesCount > 0 ? '#f59e0b' : '#34d399'"
              />
              {{ isEntryDirty || dirtySubfilesCount > 0 ? 'Есть несохранённые правки' : (isEditing ? 'Синхронизировано' : 'Черновик') }}
            </span>
            <span>Язык: <b>{{ activeEditorLanguage.toUpperCase() }}</b></span>
            <span>UTF-8</span>
          </div>
          <div class="status-right">
            <span>Файлов в проекте: {{ moduleFiles.length + 1 }}</span>
            <span>Ctrl+S — сохранить файл</span>
          </div>
        </footer>
      </section>

      <div
          v-show="showInspector"
          class="pane-resizer"
          :class="{ active: resizingSide === 'inspector' }"
          title="Потяните для изменения ширины (двойной клик — сброс)"
          @mousedown="startResize('inspector', $event)"
          @dblclick="resetPaneWidth('inspector')"
      />

      <aside
          v-show="showInspector"
          class="sidebar-pane"
          :style="{ width: `${inspectorWidth}px` }"
      >
        <UIMoloSection>
          <template #header>
            <span class="pane-sec-title">Параметры модуля</span>
          </template>
          <template #main>
            <div class="form-vertical-stack">
              <UIMoloInput
                  v-model="formData.name"
                  compact
                  lRequired
                  tLabel="Название модуля"
                  placeholder="Мой компонент"
              />

              <div class="grid-two-col">
                <UIMoloInput
                    v-model="formData.fileName"
                    compact
                    lRequired
                    tLabel="Имя файла"
                    placeholder="MyComponent"
                />
                <UIMoloSelect
                    v-model="formData.format"
                    compact
                    :parent="availableFormats"
                    children="label"
                    tLabel="Формат"
                    valueKey="value"
                />
              </div>

              <UIMoloInput
                  v-model="formData.description"
                  compact
                  tLabel="Описание назначения"
                  placeholder="Что выполняет модуль..."
              />

              <UIMoloInput
                  v-model="tagsInput"
                  compact
                  tLabel="Теги (через запятую)"
                  placeholder="ui, chart, report"
              />

              <UIMoloStickerPicker
                  v-model="formData.icon"
                  label="Иконка в меню (MoloSticker)"
              />

              <div class="custom-check-row">
                <UIMoloToggle
                    v-model="formData.isPublic"
                    compact
                    tLabel="Доступ:"
                    :label="formData.isPublic ? 'Открытый' : 'Приватный'"
                />
              </div>
            </div>
          </template>
        </UIMoloSection>

        <UIMoloSection>
          <template #header>
            <div class="menu-head-between">
              <span class="pane-sec-title">Интеграция в меню</span>
              <UIMoloButton
                  class="small transparent add-loc-btn"
                  title="Создать новое место"
                  @click="openCreateLocationModal"
              >
                <UIMoloSticker name="plus" :size="11" />
                Место
              </UIMoloButton>
            </div>
          </template>
          <template #main>
            <div class="form-vertical-stack">
              <UIMoloSelect
                  v-model="selectedGroupId"
                  compact
                  :disabled="!locations || locations.length === 0 ? 'Нет доступных групп' : 'Выберите группу...'"
                  :parent="locations"
                  children="groupTitle"
                  tLabel="Группа меню"
                  valueKey="groupId"
              />

              <UIMoloSelect
                  v-if="availableParents.length"
                  v-model="selectedParentId"
                  compact
                  :parent="availableParents"
                  children="title"
                  disabled="Корень группы (опционально)"
                  tLabel="Родительский раздел"
                  valueKey="id"
              />

              <UIMoloButton
                  class="small full confirm"
                  :disabled="!selectedGroupId"
                  :loading="adding"
                  @click="addModuleToMenu"
              >
                Закрепить в меню
              </UIMoloButton>
            </div>
          </template>
        </UIMoloSection>

        <UIMoloSection>
          <template #header>
            <span class="pane-sec-title">Превью-изображение</span>
          </template>
          <template #main>
            <div class="preview-box">
              <div v-if="formData.previewImage" class="img-frame">
                <img :src="formData.previewImage" alt="Превью" />
                <UIMoloButton
                    class="small close del-preview-badge"
                    title="Удалить превью"
                    @click="removePreview"
                >
                  <UIMoloSticker name="x" :size="11" />
                </UIMoloButton>
              </div>
              <div v-else class="img-placeholder">
                <UIMoloSticker name="image" :size="15" />
                <span>Нет изображения</span>
              </div>

              <div class="img-upload-input">
                <UIMoloInput
                    compact
                    accept="image/*"
                    type="file"
                    @change="handleImageUpload"
                />
              </div>
            </div>
          </template>
        </UIMoloSection>
      </aside>
    </main>

    <UIMoloModal
        v-model="showFileModal"
        :title="editingFilePath ? 'Свойства файла' : 'Новый файл проекта'"
        :confirm-text="editingFilePath ? 'Применить' : 'Создать и открыть'"
        cancel-text="Отмена"
        width="540px"
        :loading="loadingUPD"
        @confirm="submitFileModal"
        @cancel="closeFileModal"
    >
      <template #body>
        <div class="form-vertical-stack">
          <div class="grid-two-col">
            <UIMoloInput
                v-model="fileForm.name"
                compact
                lRequired
                placeholder="Button"
                tLabel="Имя файла"
            />
            <UIMoloSelect
                v-model="fileForm.format"
                compact
                :parent="fileFormats"
                children="label"
                tLabel="Формат"
                valueKey="value"
            />
          </div>

          <UIMoloInput
              v-model="fileForm.path"
              compact
              placeholder="components/ui/Button.vue"
              tLabel="Путь в проекте (папки через /)"
          />

          <div class="custom-check-row">
            <UIMoloToggle
                v-model="fileForm.isServer"
                compact
                tLabel="Среда:"
                :label="fileForm.isServer ? 'Серверный (Server)' : 'Клиентский (Client)'"
            />
          </div>
        </div>
      </template>
    </UIMoloModal>

    <UIMoloModal
        v-model="showFolderModal"
        title="Новая папка"
        confirm-text="Создать"
        cancel-text="Отмена"
        width="420px"
        @confirm="submitCreateFolder"
        @cancel="showFolderModal = false"
    >
      <template #body>
        <UIMoloInput
            v-model="newFolderPath"
            compact
            lRequired
            tLabel="Путь папки"
            placeholder="components/modals"
            @keydown.enter="submitCreateFolder"
        />
      </template>
    </UIMoloModal>

    <UIMoloModal
        v-model="showDeleteFileConfirm"
        title="Удалить файл?"
        :modal-text="`Файл «${pendingDeleteFilePath}» будет удалён из проекта.`"
        confirm-text="Удалить"
        cancel-text="Отмена"
        width="420px"
        @confirm="confirmDeleteFile"
        @cancel="showDeleteFileConfirm = false"
    />

    <UIMoloModal
        v-model="menuLocationModalOpen"
        title="Создание места в меню"
        confirm-text="Создать место"
        cancel-text="Отмена"
        width="550px"
        close-on-overlay
        :loading="creating"
        @confirm="handleSaveLocation"
    >
      <template #body>
        <div class="form-vertical-stack">
          <div class="grid-two-col">
            <UIMoloInput
                v-model="modalLocationForm.title"
                compact
                tLabel="Название места"
                lRequired
                placeholder="Склад"
            />
            <UIMoloInput
                v-model="modalLocationForm.placeName"
                compact
                tLabel="Ключ маршрута"
                lRequired
                placeholder="storage"
            />
          </div>

          <UIMoloStickerPicker
              v-model="modalLocationForm.icon"
              label="Иконка раздела в меню"
          />

          <UIMoloSelect
              v-model="modalLocationForm.parentId"
              compact
              :parent="parentLocationOptions"
              children="title"
              tLabel="Родительский раздел"
              valueKey="id"
          />

          <UIMoloInput
              v-model.number="modalLocationForm.order"
              compact
              tLabel="Порядковый номер"
              type="number"
              placeholder="0"
          />
        </div>
      </template>
    </UIMoloModal>

    <UIMoloModal
        v-model="showDeleteConfirm"
        title="Удаление модуля"
        :modal-text="`Вы уверены, что хотите безвозвратно удалить модуль «${formData.name || formData.fileName}»? Он также будет автоматически удалён из всех привязанных пунктов меню.`"
        confirm-text="Удалить"
        cancel-text="Отмена"
        width="480px"
        :loading="isDeletingModule"
        @confirm="handleDeleteModule"
        @cancel="showDeleteConfirm = false"
    />
  </div>
</template>

<style scoped>
.creator-workspace {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 90vh;
  background: var(--half_opacity_bg);
  color: #e0e0e0;
  box-sizing: border-box;
  overflow: hidden;
  user-select: none;
}

.creator-workspace.is-resizing {
  cursor: col-resize;
}

.hidden-file-input {
  display: none;
}

.top-nav-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 12px;
  background: var(--half_opacity_bg);
  border-bottom: 1px solid var(--half_opacity_border);
  flex-shrink: 0;
  gap: 10px;
}

.nav-left,
.nav-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-sq {
  padding: 4px 7px !important;
  min-width: 28px;
}

.micro-btn {
  padding: 2px 4px !important;
  min-height: 20px !important;
  min-width: 20px;
  border-radius: 4px !important;
  color: #94a3b8;
}

.micro-btn:hover {
  background: rgba(255, 255, 255, 0.1) !important;
  color: #ffffff;
}

.danger-micro:hover {
  background: rgba(244, 63, 94, 0.2) !important;
  color: #fda4af !important;
}

.badge-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  background: rgba(255, 255, 255, 0.04);
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--half_opacity_border);
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.select-wrap {
  width: 200px;
}

.dirty-badge {
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.25);
  color: #fcd34d;
  font-size: 10px;
  font-weight: 700;
}

.ide-layout {
  flex: 1 1 0%;
  display: flex;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.pane-resizer {
  width: 4px;
  flex-shrink: 0;
  cursor: col-resize;
  background: transparent;
  position: relative;
  z-index: 15;
  transition: background 0.15s ease;
}

.pane-resizer:hover,
.pane-resizer.active {
  background: rgba(56, 189, 248, 0.55);
}

.explorer-pane {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--half_opacity_border);
  background: rgba(10, 12, 18, 0.35);
  transition: background 0.15s ease, box-shadow 0.15s ease;
}

.explorer-pane.drop-root-active {
  background: rgba(56, 189, 248, 0.06);
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.45);
}

.explorer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border-bottom: 1px solid var(--half_opacity_border);
  flex-shrink: 0;
}

.explorer-title {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #8c8c9e;
}

.explorer-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
}

.explorer-search {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.search-clear-btn {
  flex-shrink: 0;
}

.explorer-tree-scroll {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 0 12px;
}

.project-root-row {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #94a3b8;
  border-radius: 4px;
}

.project-root-row.drop-target {
  background: rgba(56, 189, 248, 0.18);
  color: #ffffff;
}

.root-chevron {
  opacity: 0.7;
}

.root-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.explorer-loader {
  display: flex;
  justify-content: center;
  padding: 20px;
}

.tree-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tree-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 27px;
  padding: 0 8px 0 14px;
  font-size: 12.5px;
  color: #cbd5e1;
  cursor: pointer;
  border-left: 2px solid transparent;
  transition: background 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

.tree-row:hover {
  background: rgba(255, 255, 255, 0.055);
  color: #ffffff;
}

.tree-row.active {
  background: rgba(56, 189, 248, 0.15);
  border-left-color: #38bdf8;
  color: #ffffff;
  font-weight: 500;
}

.tree-row.dragging {
  opacity: 0.4;
}

.tree-row.drop-target {
  background: rgba(56, 189, 248, 0.22) !important;
  outline: 1px dashed rgba(56, 189, 248, 0.8);
  outline-offset: -1px;
  color: #ffffff;
}

.folder-chevron {
  color: #7b849b;
  transition: transform 0.15s ease;
}

.folder-chevron.open {
  transform: rotate(90deg);
}

.folder-sticker {
  color: #60a5fa;
}

.deps-sticker {
  color: #34d399;
}

.json-sticker {
  color: #fbbf24;
}

.tree-ext-icon {
  width: 14px;
  height: 14px;
  object-fit: contain;
  flex-shrink: 0;
}

.tree-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-label-group {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  overflow: hidden;
}

.tree-label-group .tree-label {
  flex: 0 1 auto;
}

.tree-sub-label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 11px;
  color: #64748b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-row.active .tree-sub-label,
.tree-row:hover .tree-sub-label {
  color: #94a3b8;
}

.folder-count {
  font-size: 10px;
  color: #64748b;
  padding: 0 4px;
}

.node-pill {
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

.node-pill.entry {
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.node-pill.server {
  background: rgba(129, 140, 248, 0.2);
  color: #a5b4fc;
}

.node-pill.mini {
  font-size: 8.5px;
  padding: 0 4px;
}

.dirty-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.7);
  flex-shrink: 0;
}

.row-actions {
  display: none;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.tree-row:hover .row-actions {
  display: flex;
}

.tree-row:hover .folder-count {
  display: none;
}

.explorer-drop-wrap {
  padding: 8px 10px 4px;
}

.drop-upload-btn {
  border-style: dashed !important;
  font-size: 11px !important;
  color: #94a3b8 !important;
}

.tree-divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.06);
  margin: 6px 10px;
}

.editor-pane {
  flex: 1 1 0%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--half_opacity_bg);
}

.ide-tab-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--half_opacity_border);
  background: rgba(0, 0, 0, 0.16);
  flex-shrink: 0;
  min-height: 35px;
}

.tabs-scroll {
  display: flex;
  align-items: stretch;
  overflow-x: auto;
  flex: 1;
  min-width: 0;
}

.tabs-scroll::-webkit-scrollbar {
  height: 3px;
}

.ide-tab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px 6px 12px;
  border-right: 1px solid var(--half_opacity_border);
  border-bottom: 2px solid transparent;
  color: #94a3b8;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.ide-tab:hover {
  background: rgba(255, 255, 255, 0.04);
  color: #e2e8f0;
}

.ide-tab.active {
  background: #1a1b26;
  color: #ffffff;
  font-weight: 600;
  border-bottom-color: #38bdf8;
}

.tab-ext-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}

.tab-close-btn {
  margin-left: 2px;
}

.tab-bar-right {
  padding: 0 8px;
  flex-shrink: 0;
}

.breadcrumbs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 12px;
  background: rgba(26, 27, 38, 0.65);
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  font-size: 11px;
  color: #7b849b;
  flex-shrink: 0;
}

.breadcrumbs-trail {
  display: flex;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.crumb-sep {
  opacity: 0.45;
}

.crumb-item.current {
  color: #cbd5e1;
  font-weight: 500;
}

.crumb-action-btn {
  min-height: 22px !important;
  padding: 2px 6px !important;
  font-size: 11px !important;
  color: #94a3b8 !important;
}

.tab-content-area {
  flex: 1 1 0%;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.monaco-full-height {
  width: 100%;
  height: 100%;
}

.py-console-dock {
  height: 260px;
  flex-shrink: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.os-drop-overlay {
  position: absolute;
  inset: 10px;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: rgba(10, 16, 28, 0.82);
  border: 2px dashed rgba(56, 189, 248, 0.75);
  backdrop-filter: blur(8px);
  pointer-events: none;
}

.os-drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: #e0f2fe;
  text-align: center;
}

.os-drop-card strong {
  font-size: 15px;
  color: #ffffff;
}

.os-drop-card span {
  font-size: 12.5px;
  color: #7dd3fc;
}

.os-drop-card small {
  font-size: 11px;
  color: #94a3b8;
}

.fade-overlay-enter-active,
.fade-overlay-leave-active {
  transition: opacity 0.15s ease;
}

.fade-overlay-enter-from,
.fade-overlay-leave-to {
  opacity: 0;
}

.deps-view-wrap {
  flex: 1;
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.deps-container {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.deps-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.dep-switch-tabs {
  display: flex;
  gap: 6px;
}

.dep-add-inline {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dep-list-table {
  background: #16161d;
  border: 1px solid var(--half_opacity_border);
  border-radius: 8px;
  overflow: hidden;
}

.dep-row-head {
  display: grid;
  grid-template-columns: 1fr 140px 36px;
  padding: 8px 12px;
  font-size: 11px;
  color: #8c8c9e;
  border-bottom: 1px solid var(--half_opacity_border);
  text-transform: uppercase;
}

.dep-row-item {
  display: grid;
  grid-template-columns: 1fr 140px 36px;
  align-items: center;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.03);
  font-size: 12px;
}

.pkg-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  font-family: monospace;
}

.pkg-ver {
  color: #4ade80;
  font-family: monospace;
}

.subview-empty {
  padding: 30px;
  text-align: center;
  color: #7b7b8f;
  font-size: 12px;
}

.ide-status-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 12px;
  background: var(--half_opacity_bg);
  border-top: 1px solid var(--half_opacity_border);
  font-size: 10.5px;
  color: #6e778b;
  flex-shrink: 0;
}

.status-left,
.status-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.status-sync {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.sidebar-pane {
  flex-shrink: 0;
  border-left: 1px solid var(--half_opacity_border);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  overflow-y: auto;
}

.pane-sec-title {
  font-size: 12px !important;
  font-weight: 700;
  color: #c7c7c7;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}

.form-vertical-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.grid-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.custom-check-row {
  padding-top: 4px;
}

.menu-head-between {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
}

.add-loc-btn {
  min-height: 22px !important;
  padding: 2px 6px !important;
  font-size: 11px !important;
  color: #38bdf8 !important;
}

.preview-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.img-frame {
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  width: 84px;
  height: 84px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--half_opacity_border);
}

.img-frame img {
  width: 80%;
  height: 80%;
  object-fit: contain;
}

.del-preview-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  padding: 2px 4px !important;
  min-height: 20px !important;
}

.img-placeholder {
  width: 100%;
  height: 60px;
  border: 1px dashed var(--half_opacity_border);
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 11px;
  color: #666;
}

.img-upload-input {
  width: 100%;
}

@media (max-width: 960px) {
  .ide-layout {
    flex-direction: column;
  }
  .pane-resizer {
    display: none;
  }
  .explorer-pane,
  .sidebar-pane {
    width: 100% !important;
    max-height: 240px;
    border-left: none;
    border-right: none;
    border-bottom: 1px solid var(--half_opacity_border);
  }
}
</style>