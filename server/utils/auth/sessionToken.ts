// server/utils/auth/sessionToken.ts
// Системная криптографическая система JWT и серверных сессий MoloFlow.
//
// Как устроено:
//   1. Мастер-ключ системы (512 бит, CSPRNG) автоматически создаётся один раз и хранится в MongoDB (molo_settings).
//   2. Опциональный JWT_SECRET из .env проходит проверку стойкости (мин. 32 символа и достаточная энтропия)
//      и подмешивается через HKDF-SHA256 как серверный pepper — слабые строки отклоняются.
//   3. Для каждого типа токена (user, enterprise, pre_2fa, setup_2fa) выводится ОТДЕЛЬНЫЙ ключ (domain separation).
//   4. Каждая пользовательская сессия регистрируется в коллекции user_sessions (jti + tokenVersion),
//      поэтому подделанные или отозванные токены не принимаются, а выход (logout) отзывает токен мгновенно.
import { createHash, hkdfSync, randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { createError, deleteCookie, setCookie, type H3Event } from 'h3'
import { User } from '~~/server/models/user.model'

export const SESSION_COOKIE = 'molo_session'
export const USER_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7 // 7 дней
export const ENTERPRISE_TOKEN_TTL_SECONDS = 60 * 60 * 24 // 24 часа
export const PRE_2FA_TTL_SECONDS = 60 * 5 // 5 минут между шагом пароля и шагом 2FA
export const SETUP_2FA_TTL_SECONDS = 60 * 10 // 10 минут на сканирование QR и подтверждение

const JWT_ISSUER = 'moloflow'
const JWT_AUDIENCE = 'moloflow-api'
const OID_RE = /^[a-f0-9]{24}$/i
const SESSION_CACHE_TTL_MS = 15_000
const SESSION_CACHE_MAX = 2000

export type TokenPurpose = 'user' | 'enterprise' | 'pre_2fa' | 'setup_2fa'

interface SystemKeyDoc {
    _id: string
    secret: string
    kid: string
    createdAt: Date
}

interface CachedSession {
    userId: string
    tokenVersion: number
    expiresAtMs: number
    checkedAt: number
}

const g = globalThis as unknown as {
    __moloJwtSystemKey?: SystemKeyDoc | null
    __moloJwtSystemKeyPromise?: Promise<SystemKeyDoc> | null
    __moloJwtDerivedCache?: Map<string, Buffer>
    __moloSessionIndexReady?: boolean
    __moloSessionCache?: Map<string, CachedSession>
}

const derivedCache: Map<string, Buffer> = (g.__moloJwtDerivedCache ??= new Map())
const sessionCache: Map<string, CachedSession> = (g.__moloSessionCache ??= new Map())

const WEAK_SUBSTRINGS = [
    'password', 'secret', 'qwerty', '123456', 'abcdef', 'admin', 'moloflow', 'changeme', 'default', 'example', 'test'
]

/**
 * Проверяет стойкость опционального JWT_SECRET из .env.
 * Если переменная не задана — возвращает null (система использует автогенерируемый 512-битный системный ключ).
 * Если переменная задана, но слабая — бросает ошибку, чтобы нельзя было прописать «что угодно».
 */
export function validateEnvJwtSecret(raw: string | undefined | null): string | null {
    const value = String(raw ?? '').trim()
    if (!value) return null

    if (value.length < 32) {
        throw createError({
            statusCode: 500,
            message: 'Небезопасный JWT_SECRET в .env: минимум 32 случайных символа (или удалите JWT_SECRET для автогенерации системного ключа)'
        })
    }

    const uniqueChars = new Set(value).size
    if (uniqueChars < 10) {
        throw createError({
            statusCode: 500,
            message: 'Небезопасный JWT_SECRET в .env: слишком низкая энтропия (повторяющиеся символы)'
        })
    }

    const lower = value.toLowerCase()
    if (WEAK_SUBSTRINGS.some((w) => lower.includes(w))) {
        throw createError({
            statusCode: 500,
            message: 'Небезопасный JWT_SECRET в .env: содержит словарное слово или шаблон. Сгенерируйте случайный hex/base64 ключ или удалите переменную.'
        })
    }

    return value
}

function readRawEnvJwtSecret(): string {
    try {
        const cfg: any = typeof useRuntimeConfig === 'function' ? useRuntimeConfig() : null
        if (cfg?.jwtSecret) return String(cfg.jwtSecret)
    } catch {
        // вне Nitro-контекста (например, в unit-тестах)
    }
    return String(process.env.JWT_SECRET || process.env.NUXT_JWT_SECRET || '')
}

/**
 * Загружает или атомарно создаёт 512-битный системный мастер-ключ в MongoDB (molo_settings).
 */
async function loadSystemMasterKey(): Promise<SystemKeyDoc> {
    if (g.__moloJwtSystemKey) return g.__moloJwtSystemKey
    if (g.__moloJwtSystemKeyPromise) return g.__moloJwtSystemKeyPromise

    g.__moloJwtSystemKeyPromise = (async () => {
        const db = mongoose.connection.db
        if (!db) {
            throw createError({ statusCode: 503, message: 'MongoDB ещё не подключена (невозможно получить системный ключ JWT)' })
        }
        const col: any = db.collection('molo_settings')
        const generatedSecret = randomBytes(64).toString('hex')
        const generatedKid = randomBytes(8).toString('hex')
        await col.updateOne(
            { _id: 'jwtSystemKey' },
            {
                $setOnInsert: {
                    secret: generatedSecret,
                    kid: generatedKid,
                    createdAt: new Date()
                }
            },
            { upsert: true }
        )
        const doc = await col.findOne({ _id: 'jwtSystemKey' })
        if (!doc?.secret) {
            throw createError({ statusCode: 500, message: 'Не удалось инициализировать системный ключ JWT' })
        }
        const normalized: SystemKeyDoc = {
            _id: String(doc._id),
            secret: String(doc.secret),
            kid: String(doc.kid || 'v2'),
            createdAt: doc.createdAt ? new Date(doc.createdAt) : new Date()
        }
        g.__moloJwtSystemKey = normalized
        return normalized
    })().finally(() => {
        g.__moloJwtSystemKeyPromise = null
    })

    return g.__moloJwtSystemKeyPromise
}

export function deriveKeyFromParts(masterSecret: string, envPepper: string | null, purpose: TokenPurpose): Buffer {
    const salt = envPepper ? `env:${envPepper}` : 'moloflow-system-managed-jwt-v2'
    const cacheKey = createHash('sha256').update(`${masterSecret}|${salt}|${purpose}`).digest('hex')
    const cached = derivedCache.get(cacheKey)
    if (cached) return cached

    const ikm = /^[a-f0-9]+$/i.test(masterSecret) && masterSecret.length >= 64
        ? Buffer.from(masterSecret, 'hex')
        : Buffer.from(masterSecret, 'utf8')

    const derived = Buffer.from(
        hkdfSync(
            'sha256',
            ikm,
            Buffer.from(salt, 'utf8'),
            Buffer.from(`moloflow:jwt:v2:${purpose}`, 'utf8'),
            32
        )
    )
    if (derivedCache.size > 64) derivedCache.clear()
    derivedCache.set(cacheKey, derived)
    return derived
}

/**
 * Возвращает HKDF-производный ключ подписи для конкретного типа токена.
 */
export async function getSigningKey(purpose: TokenPurpose): Promise<{ key: Buffer; kid: string }> {
    const envPepper = validateEnvJwtSecret(readRawEnvJwtSecret())
    const master = await loadSystemMasterKey()
    return {
        key: deriveKeyFromParts(master.secret, envPepper, purpose),
        kid: master.kid
    }
}

/**
 * Синхронное получение закэшированного ключа (для sync-контекстов вроде getTenantId после прогрева).
 */
export function getCachedSigningKeySync(purpose: TokenPurpose): Buffer | null {
    if (!g.__moloJwtSystemKey) return null
    try {
        const envPepper = validateEnvJwtSecret(readRawEnvJwtSecret())
        return deriveKeyFromParts(g.__moloJwtSystemKey.secret, envPepper, purpose)
    } catch {
        return null
    }
}

async function getSessionsCollection() {
    const db = mongoose.connection.db
    if (!db) {
        throw createError({ statusCode: 503, message: 'MongoDB ещё не подключена' })
    }
    const col = db.collection('user_sessions')
    if (!g.__moloSessionIndexReady) {
        g.__moloSessionIndexReady = true
        try {
            await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'molo_session_ttl' })
            await col.createIndex({ userId: 1, revokedAt: 1 }, { name: 'molo_session_user' })
        } catch {
            g.__moloSessionIndexReady = false
        }
    }
    return col
}

function cacheSessionEntry(jti: string, entry: CachedSession) {
    if (sessionCache.size >= SESSION_CACHE_MAX) {
        const oldest = sessionCache.keys().next().value
        if (oldest) sessionCache.delete(oldest)
    }
    sessionCache.set(jti, entry)
}

export function evictUserSessionCache(userId?: string, jti?: string) {
    if (jti) {
        sessionCache.delete(jti)
        return
    }
    if (userId) {
        for (const [k, v] of sessionCache.entries()) {
            if (v.userId === String(userId)) sessionCache.delete(k)
        }
        return
    }
    sessionCache.clear()
}

/**
 * Создаёт серверную запись сессии в MongoDB и выпускает подписанный пользовательский JWT.
 */
export async function issueUserSession(
    userId: string,
    tokenVersion = 0,
    meta?: { ip?: string; userAgent?: string }
): Promise<{ token: string; jti: string; expiresAt: Date }> {
    const uid = String(userId)
    if (!OID_RE.test(uid)) {
        throw createError({ statusCode: 400, message: 'Некорректный ID пользователя' })
    }

    const jti = randomBytes(24).toString('hex')
    const now = new Date()
    const expiresAt = new Date(now.getTime() + USER_SESSION_TTL_SECONDS * 1000)

    const col = await getSessionsCollection()
    await col.insertOne({
        _id: jti as any,
        userId: uid,
        tokenVersion,
        createdAt: now,
        expiresAt,
        revokedAt: null,
        ip: meta?.ip ? String(meta.ip).slice(0, 100) : '',
        userAgent: meta?.userAgent ? String(meta.userAgent).slice(0, 300) : ''
    })

    const { key, kid } = await getSigningKey('user')
    const token = jwt.sign(
        {
            sub: uid,
            userId: uid,
            type: 'user',
            jti,
            tv: tokenVersion
        },
        key,
        {
            algorithm: 'HS256',
            keyid: kid,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: USER_SESSION_TTL_SECONDS
        }
    )

    cacheSessionEntry(jti, {
        userId: uid,
        tokenVersion,
        expiresAtMs: expiresAt.getTime(),
        checkedAt: Date.now()
    })

    return { token, jti, expiresAt }
}

/**
 * Проверяет подпись JWT, сверяет наличие активной сессии в user_sessions и актуальный tokenVersion пользователя.
 */
export async function verifyUserSessionToken(
    rawToken: string
): Promise<{ userId: string; jti: string; tokenVersion: number } | null> {
    if (!rawToken || typeof rawToken !== 'string') return null

    const { key } = await getSigningKey('user')
    let decoded: any
    try {
        decoded = jwt.verify(rawToken, key, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE
        })
    } catch {
        return null
    }

    const userId = String(decoded?.userId || decoded?.sub || '')
    const jti = String(decoded?.jti || '')
    const tv = typeof decoded?.tv === 'number' ? decoded.tv : -1
    if (decoded?.type !== 'user' || !OID_RE.test(userId) || !jti || tv < 0) {
        return null
    }

    const nowMs = Date.now()
    const cached = sessionCache.get(jti)
    if (cached && cached.userId === userId && cached.tokenVersion === tv) {
        if (cached.expiresAtMs <= nowMs) {
            sessionCache.delete(jti)
            return null
        }
        if (nowMs - cached.checkedAt < SESSION_CACHE_TTL_MS) {
            return { userId, jti, tokenVersion: tv }
        }
    }

    const col = await getSessionsCollection()
    const [sessionDoc, userDoc]: [any, any] = await Promise.all([
        col.findOne({ _id: jti as any, userId, revokedAt: null }),
        User.findById(userId).select('tokenVersion').lean()
    ])

    if (!sessionDoc || !userDoc) {
        sessionCache.delete(jti)
        return null
    }

    const expiresAtMs = new Date(sessionDoc.expiresAt).getTime()
    const currentTv = typeof userDoc.tokenVersion === 'number' ? userDoc.tokenVersion : 0
    if (expiresAtMs <= nowMs || sessionDoc.tokenVersion !== tv || currentTv !== tv) {
        sessionCache.delete(jti)
        return null
    }

    cacheSessionEntry(jti, {
        userId,
        tokenVersion: tv,
        expiresAtMs,
        checkedAt: nowMs
    })

    return { userId, jti, tokenVersion: tv }
}

/** Отзывает конкретную сессию (при выходе). */
export async function revokeSession(jti: string): Promise<void> {
    if (!jti) return
    sessionCache.delete(jti)
    try {
        const col = await getSessionsCollection()
        await col.updateOne({ _id: jti as any }, { $set: { revokedAt: new Date() } })
    } catch {
        // игнорируем, если БД временно недоступна при logout
    }
}

/** Отзывает все сессии пользователя и инкрементирует tokenVersion (смена пароля / 2FA). */
export async function revokeAllUserSessions(userId: string): Promise<number> {
    const uid = String(userId)
    evictUserSessionCache(uid)
    const updated: any = await User.findByIdAndUpdate(
        uid,
        { $inc: { tokenVersion: 1 } },
        { new: true }
    ).select('tokenVersion').lean()
    const nextTv = typeof updated?.tokenVersion === 'number' ? updated.tokenVersion : 1
    try {
        const col = await getSessionsCollection()
        await col.updateMany({ userId: uid, revokedAt: null }, { $set: { revokedAt: new Date() } })
    } catch {
        // tokenVersion уже увеличен — старые сессии всё равно недействительны
    }
    return nextTv
}

/** Токен контекста предприятия (только для определения enterpriseId, не задаёт личность). */
export async function issueEnterpriseToken(enterpriseId: string): Promise<string> {
    const { key, kid } = await getSigningKey('enterprise')
    return jwt.sign(
        { type: 'enterprise', enterpriseId: String(enterpriseId) },
        key,
        {
            algorithm: 'HS256',
            keyid: kid,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: ENTERPRISE_TOKEN_TTL_SECONDS
        }
    )
}

export async function verifyEnterpriseToken(rawToken: string): Promise<{ enterpriseId: string } | null> {
    if (!rawToken) return null
    try {
        const { key } = await getSigningKey('enterprise')
        const decoded: any = jwt.verify(rawToken, key, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE
        })
        if (decoded?.type === 'enterprise' && OID_RE.test(String(decoded.enterpriseId || ''))) {
            return { enterpriseId: String(decoded.enterpriseId) }
        }
    } catch {
        // invalid
    }
    return null
}

/** Краткоживущий подписанный challenge-токен после успешной проверки пароля (шаг 1 → шаг 2 2FA). */
export async function issuePre2FAToken(userId: string, isFirstTime: boolean): Promise<string> {
    const { key, kid } = await getSigningKey('pre_2fa')
    return jwt.sign(
        {
            type: 'pre_2fa',
            sub: String(userId),
            userId: String(userId),
            isFirstTime: Boolean(isFirstTime),
            nonce: randomBytes(12).toString('hex')
        },
        key,
        {
            algorithm: 'HS256',
            keyid: kid,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: PRE_2FA_TTL_SECONDS
        }
    )
}

export async function verifyPre2FAToken(rawToken: string): Promise<{ userId: string; isFirstTime: boolean } | null> {
    if (!rawToken || typeof rawToken !== 'string') return null
    try {
        const { key } = await getSigningKey('pre_2fa')
        const decoded: any = jwt.verify(rawToken, key, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE
        })
        const uid = String(decoded?.userId || decoded?.sub || '')
        if (decoded?.type === 'pre_2fa' && OID_RE.test(uid)) {
            return { userId: uid, isFirstTime: Boolean(decoded.isFirstTime) }
        }
    } catch {
        // invalid or expired
    }
    return null
}

/** Подписанный токен настройки 2FA: связывает userId и сгенерированный сервером secret. */
export async function issueSetup2FAToken(userId: string, secret: string): Promise<string> {
    const { key, kid } = await getSigningKey('setup_2fa')
    return jwt.sign(
        {
            type: 'setup_2fa',
            sub: String(userId),
            userId: String(userId),
            secret
        },
        key,
        {
            algorithm: 'HS256',
            keyid: kid,
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            expiresIn: SETUP_2FA_TTL_SECONDS
        }
    )
}

export async function verifySetup2FAToken(rawToken: string): Promise<{ userId: string; secret: string } | null> {
    if (!rawToken || typeof rawToken !== 'string') return null
    try {
        const { key } = await getSigningKey('setup_2fa')
        const decoded: any = jwt.verify(rawToken, key, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE
        })
        const uid = String(decoded?.userId || decoded?.sub || '')
        const secret = String(decoded?.secret || '')
        if (decoded?.type === 'setup_2fa' && OID_RE.test(uid) && secret.length >= 16) {
            return { userId: uid, secret }
        }
    } catch {
        // invalid or expired
    }
    return null
}

export function setSessionCookie(event: H3Event, token: string) {
    setCookie(event, SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: !import.meta.dev,
        path: '/',
        maxAge: USER_SESSION_TTL_SECONDS
    })
}

export function clearSessionCookie(event: H3Event) {
    deleteCookie(event, SESSION_COOKIE, {
        httpOnly: true,
        sameSite: 'lax',
        secure: !import.meta.dev,
        path: '/'
    })
    deleteCookie(event, 'token', { path: '/' })
}
