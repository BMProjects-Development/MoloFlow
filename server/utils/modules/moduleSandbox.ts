import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { createError } from 'h3'
import { tenantModels } from '~~/server/utils/tenant/tenantDb'
import { createSandboxDb } from '~~/server/utils/moloDb/sandboxApi'
import { extractModuleEnv } from '~~/server/utils/modules/moduleEnv'
import { ensureModuleNpmDeps } from '~~/server/utils/modules/npmDeps'

export type LogLevel = 'info' | 'success' | 'warning' | 'error'

export interface SandboxLogEntry {
    level: LogLevel
    source: string
    text: string
    ts: number
}

export interface ClientAction {
    type: 'openWindow' | 'notify' | 'custom'
    payload: any
}

const ALLOWED_NODE_BUILTINS = new Set([
    'path', 'crypto', 'url', 'util', 'buffer', 'events',
    'querystring', 'stream', 'http', 'https', 'zlib'
])
const BLOCKED_MODULES = new Set([
    'fs', 'fs/promises', 'child_process', 'cluster', 'worker_threads',
    'vm', 'module', 'os', 'net', 'dgram', 'tls', 'dns', 'mongoose', 'mongodb'
])

function rejectPython(format?: string) {
    if (format === 'py') {
        throw createError({ statusCode: 400, message: 'Python-модули выполняются через фоновый демон' })
    }
}

export function transformEsmToSandboxCjs(rawCode: string): string {
    let seq = 0
    const nextTmp = () => `__molo_imp_${seq++}`

    let out = String(rawCode || '')
        // Композаблы песочницы уже переданы в scope
        .replace(
            /^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]*(composables|useLogger|useNotifications|useWindowManager|useMoloDb)[^'"]*['"]\s*;?/gm,
            ''
        )
        // Side-effect import: import 'dotenv/config'
        .replace(/^\s*import\s+['"]([^'"]+)['"]\s*;?/gm, (_, mod) => `require(${JSON.stringify(mod)});`)
        // import * as Ns from 'pkg'
        .replace(
            /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
            (_, id, mod) => `const ${id} = require(${JSON.stringify(mod)});`
        )
        // import Def, { a, b as c } from 'pkg' (включая многострочные)
        .replace(
            /^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
            (_, defId, namedRaw, mod) => {
                const tmp = nextTmp()
                const named = namedRaw.replace(/\s+as\s+/g, ': ')
                return `const ${tmp} = require(${JSON.stringify(mod)}); const ${defId} = (${tmp} && ${tmp}.__esModule && 'default' in ${tmp}) ? ${tmp}.default : (${tmp}?.default ?? ${tmp}); const {${named}} = ${tmp};`
            }
        )
        // import { a, b as c } from 'pkg' (включая многострочные)
        .replace(
            /^\s*import\s+\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
            (_, namedRaw, mod) => `const {${namedRaw.replace(/\s+as\s+/g, ': ')}} = require(${JSON.stringify(mod)});`
        )
        // import Def from 'pkg'
        .replace(
            /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
            (_, defId, mod) => {
                const tmp = nextTmp()
                return `const ${tmp} = require(${JSON.stringify(mod)}); const ${defId} = (${tmp} && ${tmp}.__esModule && 'default' in ${tmp}) ? ${tmp}.default : (${tmp}?.default ?? ${tmp});`
            }
        )
        // type-only imports (TS)
        .replace(/^\s*import\s+type\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?/gm, '')

    // export ... -> CJS / локальные объявления
    out = out
        .replace(/^\s*export\s+default\s+/gm, 'module.exports.default = ')
        .replace(/^\s*export\s+(async\s+function|function|class|const|let|var)/gm, '$1')
        .replace(/^\s*export\s*\{([^}]+)\}\s*;?/gm, (_, body) => {
            const assigns = body
                .split(',')
                .map((s: string) => s.trim())
                .filter(Boolean)
                .map((part: string) => {
                    const m = part.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/)
                    if (!m) return ''
                    const localName = m[1]
                    const exportName = m[2] || localName
                    return `exports[${JSON.stringify(exportName)}] = ${localName};`
                })
                .filter(Boolean)
            return assigns.join(' ')
        })

    return out
}

function hasTopLevelSelfCall(code: string, fnName: string): boolean {
    const re = new RegExp(`^[ \\t]{0,2}(await\\s+)?${fnName}\\s*\\([^)]*\\)\\s*;?\\s*$`, 'm')
    return re.test(code)
}

function formatArg(a: any): string {
    if (a instanceof Error) return a.stack || a.message
    if (typeof a === 'object' && a !== null) {
        try { return JSON.stringify(a, null, 2) } catch { return String(a) }
    }
    return String(a)
}

function toSerializable(value: any) {
    if (value === undefined) return null
    try {
        return JSON.parse(JSON.stringify(value))
    } catch {
        return String(value)
    }
}

function normalizeRelPath(p: string): string {
    return String(p || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+/g, '/')
}

function resolveModuleSubfile(request: string, fromFile: string, files: any[]): any | null {
    if (!files?.length) return null
    const baseDir = path.posix.dirname(normalizeRelPath(fromFile || 'index.js'))
    const joined = normalizeRelPath(path.posix.join(baseDir === '.' ? '' : baseDir, request))
    const candidates = [
        joined,
        `${joined}.js`,
        `${joined}.ts`,
        `${joined}.mjs`,
        `${joined}.json`,
        `${joined}/index.js`,
        `${joined}/index.ts`
    ]
    return files.find((f: any) => {
        const p = normalizeRelPath(f?.path || f?.name || '')
        return candidates.includes(p)
    }) || null
}

export class ModuleSandbox {
    constructor(private moduleId: string, private enterpriseId: string) {}

    async prepare() {
        const module = await this.loadModule()
        if (module.format !== 'py') {
            await ensureModuleNpmDeps(`${this.enterpriseId}_${this.moduleId}`, module.dependencies, false)
        }
        return this
    }

    private async loadModule() {
        const { DynamicModule } = tenantModels(this.enterpriseId)
        const module: any = await DynamicModule.findById(this.moduleId).select('+clientBundle').lean()
        if (!module || module.isActive === false) throw createError({ statusCode: 404, message: 'Module not found' })
        return module
    }

    async reinstallDependencies(cleanCache = true) {
        const module = await this.loadModule()
        if (module.format !== 'py') {
            await ensureModuleNpmDeps(`${this.enterpriseId}_${this.moduleId}`, module.dependencies, cleanCache)
        }
        return {
            success: true,
            message: 'Dependencies reinstalled',
            dependencies: module.dependencies || {},
            cleanedCache: cleanCache
        }
    }

    async clearCache() {
        return this.reinstallDependencies(true)
    }

    private async runCode(
        rawCode: string,
        context: any,
        moduleName?: string,
        sourceName?: string,
        moduleFiles: any[] = [],
        moduleDeps?: Record<string, string> | Map<string, string>
    ) {
        const code = transformEsmToSandboxCjs(rawCode)
        const depsDir = await ensureModuleNpmDeps(`${this.enterpriseId}_${this.moduleId}`, moduleDeps, false)
        const moduleEnv = extractModuleEnv(moduleFiles)
        const sandboxProcess = { env: { ...moduleEnv } }
        const dotenvStub = { config: () => ({ parsed: { ...moduleEnv } }) }
        const skipAutoMain = hasTopLevelSelfCall(code, 'main')
        const skipAutoHandler = hasTopLevelSelfCall(code, 'handler')
        const skipAutoRun = hasTopLevelSelfCall(code, 'run')

        const defaultSource = sourceName || moduleName || 'Серверный файл'
        const logs: string[] = []
        const entries: SandboxLogEntry[] = []
        const actions: ClientAction[] = []

        const push = (level: LogLevel, source: string, args: any[]) => {
            const text = args.map(formatArg).join(' ')
            entries.push({ level, source, text, ts: Date.now() })
            logs.push(`[${source}${level === 'info' ? '' : ' ' + level.toUpperCase()}] ${text}`)
        }

        const useLogger = (source?: string) => {
            const src = source || defaultSource
            const addLog = (level: string, ...args: any[]) => {
                const lvl: LogLevel =
                    level === 'warn' ? 'warning'
                        : (['info', 'success', 'warning', 'error'] as string[]).includes(level) ? (level as LogLevel)
                            : 'info'
                push(lvl, src, args)
            }
            return {
                addLog,
                info: (...a: any[]) => addLog('info', ...a),
                success: (...a: any[]) => addLog('success', ...a),
                warn: (...a: any[]) => addLog('warning', ...a),
                warning: (...a: any[]) => addLog('warning', ...a),
                error: (...a: any[]) => addLog('error', ...a),
                debug: (...a: any[]) => addLog('info', ...a)
            }
        }

        const useWindowManager = () => ({
            openWindow: (target: string, data?: any) => {
                actions.push({ type: 'openWindow', payload: { target, data } })
            }
        })

        const useNotifications = () => ({
            info: (msg: string) => actions.push({ type: 'notify', payload: { message: msg, type: 'info' } }),
            success: (msg: string) => actions.push({ type: 'notify', payload: { message: msg, type: 'success' } }),
            warning: (msg: string) => actions.push({ type: 'notify', payload: { message: msg, type: 'warning' } }),
            error: (msg: string) => actions.push({ type: 'notify', payload: { message: msg, type: 'error' } })
        })

        const sandboxConsole = {
            log: (...a: any[]) => push('info', defaultSource, a),
            info: (...a: any[]) => push('info', defaultSource, a),
            debug: (...a: any[]) => push('info', defaultSource, a),
            warn: (...a: any[]) => push('warning', defaultSource, a),
            error: (...a: any[]) => push('error', defaultSource, a),
            table: (data: any) => push('info', defaultSource, ['TABLE:\n' + formatArg(data)])
        }

        const db = createSandboxDb(this.enterpriseId, this.moduleId)
        const useMoloDb = (name: string) => db(name)

        const hostRequire = createRequire(import.meta.url)
        const modRequire = depsDir ? createRequire(path.join(depsDir, 'package.json')) : null
        const localCache = new Map<string, any>()

        // Изолированный V8-контекст с запретом eval/new Function (блокирует побег через constructor.constructor)
        const vmContext = vm.createContext(
            {
                console: sandboxConsole,
                URL,
                URLSearchParams,
                TextEncoder,
                TextDecoder,
                AbortController,
                AbortSignal,
                atob,
                btoa,
                structuredClone,
                setTimeout,
                clearTimeout,
                setInterval,
                clearInterval,
                queueMicrotask,
                fetch,
                Buffer
            },
            {
                name: `molo_module_${this.moduleId}`,
                codeGeneration: { strings: false, wasm: false }
            }
        )
        const VM_SYNC_TIMEOUT_MS = 15_000

        const buildRequire = (currentFile: string) => {
            const req = (mod: string): any => {
                const rawMod = String(mod || '').trim()
                if (rawMod === 'dotenv' || rawMod === 'dotenv/config') return dotenvStub

                if (rawMod.startsWith('./') || rawMod.startsWith('../')) {
                    const sub = resolveModuleSubfile(rawMod, currentFile, moduleFiles)
                    if (!sub) throw new Error(`Файл модуля не найден: ${rawMod}`)
                    const subKey = normalizeRelPath(sub.path || sub.name)
                    if (localCache.has(subKey)) return localCache.get(subKey).exports

                    if (sub.format === 'json' || subKey.endsWith('.json')) {
                        const parsed = JSON.parse(String(sub.code || '{}'))
                        localCache.set(subKey, { exports: parsed })
                        return parsed
                    }

                    const subMod: { exports: Record<string, any> } = { exports: {} }
                    localCache.set(subKey, subMod)
                    const subCode = transformEsmToSandboxCjs(String(sub.code || ''))
                    const subFn = new vm.Script(
                        `(function(exports, require, module, process, dotenv, env, db, useMoloDb, console, fetch, Buffer) {\n${subCode}\n})`
                    ).runInContext(vmContext, { timeout: VM_SYNC_TIMEOUT_MS })
                    subFn(subMod.exports, buildRequire(subKey), subMod, sandboxProcess, dotenvStub, { ...moduleEnv }, db, useMoloDb, sandboxConsole, fetch, Buffer)
                    return subMod.exports
                }

                const cleanMod = rawMod.replace(/^node:/, '')
                if (BLOCKED_MODULES.has(cleanMod) || rawMod.startsWith('/') || rawMod.includes('..') || /^[a-zA-Z]:/.test(rawMod)) {
                    throw new Error(`Module ${rawMod} is not allowed in sandbox`)
                }
                if (ALLOWED_NODE_BUILTINS.has(cleanMod)) {
                    return hostRequire(rawMod)
                }
                if (modRequire) {
                    try {
                        return modRequire(rawMod)
                    } catch (err: any) {
                        if (err?.code !== 'MODULE_NOT_FOUND') throw err
                    }
                }
                throw new Error(`Пакет "${rawMod}" не найден в зависимостях модуля. Добавьте его в зависимости модуля.`)
            }
            return req
        }

        const exportsObj: Record<string, any> = {}
        const moduleObj: { exports: any } = { exports: exportsObj }

        const wrappedCode = `
      (async function(exports, require, module, __filename, __dirname, context, moduleData, console, useLogger, useWindowManager, useNotifications, fetch, Buffer, setTimeout, clearTimeout, setInterval, clearInterval, db, useMoloDb, process, dotenv, env) {
        ${code}
        const exportedDefault = module.exports && typeof module.exports === 'object' && 'default' in module.exports ? module.exports.default : undefined;
        if (!${skipAutoMain} && typeof main === 'function') {
          return await main(context);
        }
        if (!${skipAutoHandler} && typeof handler === 'function') {
          return await handler(context);
        }
        if (!${skipAutoRun} && typeof run === 'function') {
          return await run(context);
        }
        if (typeof exportedDefault === 'function') {
          return await exportedDefault(context);
        }
        return Object.keys(module.exports || {}).length ? module.exports : exports;
      })
    `

        try {
            const script = new vm.Script(wrappedCode)
            const func = script.runInContext(vmContext, { timeout: VM_SYNC_TIMEOUT_MS })

            let result = await func(
                exportsObj,
                buildRequire(sourceName || 'index.js'),
                moduleObj,
                sourceName || 'module',
                '.',
                context,
                context,
                sandboxConsole,
                useLogger,
                useWindowManager,
                useNotifications,
                fetch,
                Buffer,
                setTimeout,
                clearTimeout,
                setInterval,
                clearInterval,
                db,
                useMoloDb,
                sandboxProcess,
                dotenvStub,
                { ...moduleEnv }
            )

            if (typeof Response !== 'undefined' && result instanceof Response) {
                const text = await result.text()
                const headers = Object.fromEntries(result.headers.entries())
                const ct = String(headers['content-type'] || '')
                let body: any = text
                if (ct.includes('application/json')) {
                    try { body = JSON.parse(text) } catch {}
                }
                result = { status: result.status, headers, body }
            }

            return { result: toSerializable(result), logs, entries, actions }
        } catch (error: any) {
            push('error', defaultSource, [error?.message || String(error)])
            throw createError({
                statusCode: 500,
                message: error?.message || 'Script execution failed',
                data: { logs, entries, actions }
            })
        }
    }

    async runMain(context: any = {}) {
        const module = await this.loadModule()
        if (!module.code?.trim()) throw createError({ statusCode: 404, message: 'Module has no main code' })
        rejectPython(module.format)
        return this.runCode(module.code, context, module.name, module.name, module.files || [], module.dependencies)
    }

    async executeFile(fileName: string, data: any = {}) {
        const module = await this.loadModule()

        const file = (module.files || []).find((f: any) =>
            f.isServerFile && (f.name === fileName || f.path === fileName || f.name === `${fileName}.ts`)
        )

        if (file) {
            rejectPython(file.format)
            const sourceTitle = file.name ? file.name.replace(/\.[^/.]+$/, '') : module.name
            return this.runCode(file.code, data, module.name, sourceTitle, module.files || [], module.dependencies)
        }

        const looksLikeMainEntry =
            !fileName ||
            fileName === 'index' ||
            fileName === 'main' ||
            fileName === module.fileName ||
            fileName === module.name

        if (looksLikeMainEntry && module.code?.trim()) {
            rejectPython(module.format)
            return this.runCode(module.code, data, module.name, module.name, module.files || [], module.dependencies)
        }

        throw createError({ statusCode: 404, message: `Server file not found: ${fileName}` })
    }
}

export async function getModuleSandbox(moduleId: string, enterpriseId: string) {
    const sandbox = new ModuleSandbox(moduleId, enterpriseId)
    await sandbox.prepare()
    return sandbox
}
