// server/utils/modules/npmDeps.ts
// Изолированная установка и кэширование npm-зависимостей для JS/TS-модулей.
// С защитой от вредоносных пакетов/URL и блокировкой lifecycle-скриптов (--ignore-scripts).
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const installedHashes = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()

const SAFE_PKG_NAME_RE = /^(@[a-z0-9][a-z0-9-._~]{0,60}\/)?[a-z0-9][a-z0-9-._~]{0,100}$/
const SAFE_VERSION_RE = /^(latest|\*|[~^]?v?\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?|>=?\d+(?:\.\d+){0,2}(?:\s+<=?\d+(?:\.\d+){0,2})?)$/
const MAX_DEPS = 40

function normalizeDeps(raw: Record<string, string> | Map<string, string> | null | undefined): Record<string, string> {
    if (!raw) return {}
    const entries = raw instanceof Map ? Array.from(raw.entries()) : Object.entries(raw)
    if (entries.length > MAX_DEPS) {
        throw new Error(`Слишком много npm-зависимостей (максимум ${MAX_DEPS})`)
    }
    const out: Record<string, string> = {}
    for (const [k, v] of entries) {
        const pkg = String(k || '').trim()
        if (!pkg || pkg === 'dotenv' || pkg === 'dotenv/config') continue
        if (!SAFE_PKG_NAME_RE.test(pkg) || pkg.includes('..')) {
            throw new Error(`Недопустимое имя npm-пакета: «${pkg}»`)
        }
        const ver = String(v || '').trim() || 'latest'
        if (!SAFE_VERSION_RE.test(ver)) {
            throw new Error(`Недопустимая версия пакета «${pkg}»: «${ver}» (URL, git и file-зависимости запрещены)`)
        }
        out[pkg] = ver
    }
    return out
}

function hashDeps(deps: Record<string, string>): string {
    const sorted = Object.entries(deps)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join('|')
    return crypto.createHash('sha256').update(sorted).digest('hex')
}

async function runNpmInstall(cwd: string): Promise<void> {
    const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    await new Promise<void>((resolve, reject) => {
        const child = spawn(
            cmd,
            ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', '--loglevel=error'],
            {
                cwd,
                shell: process.platform === 'win32',
                stdio: ['ignore', 'pipe', 'pipe']
            }
        )

        let stderr = ''
        child.stderr.on('data', (d) => { stderr += String(d) })

        const timer = setTimeout(() => {
            try { child.kill('SIGKILL') } catch {}
            reject(new Error('npm install timeout (120s)'))
        }, 120_000)

        child.on('error', (err) => {
            clearTimeout(timer)
            reject(err)
        })
        child.on('close', (code) => {
            clearTimeout(timer)
            if (code === 0) resolve()
            else reject(new Error(`npm install завершился с кодом ${code}${stderr ? ': ' + stderr.trim() : ''}`))
        })
    })
}

export async function ensureModuleNpmDeps(
    cacheKey: string,
    rawDeps: Record<string, string> | Map<string, string> | null | undefined,
    forceReinstall = false
): Promise<string | null> {
    const deps = normalizeDeps(rawDeps)
    const keys = Object.keys(deps)
    if (!keys.length) return null

    const safeKey = String(cacheKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
    const dir = path.join(os.tmpdir(), 'moloflow_npm_deps', safeKey)
    const depsHash = hashDeps(deps)

    if (!forceReinstall) {
        if (installedHashes.get(safeKey) === depsHash) {
            return dir
        }
        try {
            const [savedHash, nmStat] = await Promise.all([
                fs.readFile(path.join(dir, '.deps-hash'), 'utf8'),
                fs.stat(path.join(dir, 'node_modules'))
            ])
            if (savedHash.trim() === depsHash && nmStat.isDirectory()) {
                installedHashes.set(safeKey, depsHash)
                return dir
            }
        } catch {
            // cache miss -> install
        }
    }

    const running = inflight.get(safeKey)
    if (running && !forceReinstall) return running

    const job = (async () => {
        if (forceReinstall) {
            await fs.rm(path.join(dir, 'node_modules'), { recursive: true, force: true }).catch(() => {})
        }
        await fs.mkdir(dir, { recursive: true })
        await fs.writeFile(
            path.join(dir, 'package.json'),
            JSON.stringify({ name: 'molo-mod-deps', private: true, dependencies: deps }, null, 2),
            'utf8'
        )
        await runNpmInstall(dir)
        await fs.writeFile(path.join(dir, '.deps-hash'), depsHash, 'utf8')
        installedHashes.set(safeKey, depsHash)
        return dir
    })().finally(() => {
        inflight.delete(safeKey)
    })

    inflight.set(safeKey, job)
    return job
}
