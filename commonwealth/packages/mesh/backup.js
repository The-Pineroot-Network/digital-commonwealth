'use strict'

const crypto = require('node:crypto')
const { chmod, mkdir, readdir, readFile, stat, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { canonicalJson } = require('./contact_bundle')

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 }
const KEY_LEN = 32
const SALT_LEN = 16
const IV_LEN = 12
const AUTH_TAG_LEN = 16

class ColdBackupError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'ColdBackupError'
    this.code = code
  }
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

async function walkDirectory(rootDir, currentDir = rootDir, dirs = [], files = []) {
  const entries = await readdir(currentDir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))

  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name)
    const relPath = path.relative(rootDir, absPath).split(path.sep).join('/')
    if (entry.isDirectory()) {
      dirs.push(relPath)
      await walkDirectory(rootDir, absPath, dirs, files)
    } else if (entry.isFile()) {
      const content = await readFile(absPath)
      files.push({
        path: relPath,
        size: content.length,
        sha256: sha256Hex(content),
        contentBase64: content.toString('base64')
      })
    }
  }
  return { dirs, files }
}

function assertSafeRelativePosixPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0')) {
    throw new ColdBackupError('INVALID_PATH', `Unsafe path in backup manifest: ${String(relPath)}`)
  }
  if (relPath.startsWith('/') || path.posix.isAbsolute(relPath)) {
    throw new ColdBackupError('INVALID_PATH', `Absolute path forbidden in backup manifest: ${relPath}`)
  }
  const normalized = path.posix.normalize(relPath)
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new ColdBackupError('INVALID_PATH', `Path traversal forbidden in backup manifest: ${relPath}`)
  }
  return normalized
}

async function createColdBackup({ sourceDir, passphrase, operatorId }) {
  if (typeof sourceDir !== 'string' || !sourceDir) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'sourceDir must be a non-empty path')
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'passphrase must be a non-empty string')
  }
  if (typeof operatorId !== 'string' || !operatorId.trim()) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'operatorId must be a non-empty string')
  }

  let dirStat
  try {
    dirStat = await stat(sourceDir)
  } catch (err) {
    throw new ColdBackupError('SOURCE_NOT_FOUND', `Cannot access sourceDir: ${err.message}`)
  }
  if (!dirStat.isDirectory()) {
    throw new ColdBackupError('INVALID_ARGUMENT', `sourceDir is not a directory: ${sourceDir}`)
  }

  const { dirs, files } = await walkDirectory(sourceDir)
  dirs.sort()
  files.sort((a, b) => a.path.localeCompare(b.path))

  const manifestCore = {
    operatorId,
    dirs,
    files: files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256 }))
  }
  const manifestSha256 = sha256Hex(Buffer.from(canonicalJson(manifestCore), 'utf8'))

  const snapshot = {
    version: 1,
    operatorId,
    createdAt: new Date().toISOString(),
    dirs,
    files,
    manifestSha256
  }
  const plaintext = Buffer.from(JSON.stringify(snapshot), 'utf8')

  const salt = crypto.randomBytes(SALT_LEN)
  const iv = crypto.randomBytes(IV_LEN)
  const key = crypto.scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS)

  const header = {
    version: 1,
    alg: 'scrypt-chacha20-poly1305',
    operatorId,
    kdf: { ...SCRYPT_PARAMS, keyLen: KEY_LEN },
    saltHex: salt.toString('hex'),
    ivHex: iv.toString('hex')
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')

  const cipher = crypto.createCipheriv('chacha20-poly1305', key, iv, { authTagLength: AUTH_TAG_LEN })
  cipher.setAAD(aad, { plaintextLength: plaintext.length })
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  const envelope = {
    ...header,
    authTagHex: authTag.toString('hex'),
    ciphertextBase64: ciphertext.toString('base64')
  }

  return Buffer.from(JSON.stringify(envelope), 'utf8')
}

function parseEnvelope(backupBuffer) {
  let obj
  try {
    if (Buffer.isBuffer(backupBuffer) || Uint8Array.prototype.isPrototypeOf(backupBuffer)) {
      obj = JSON.parse(Buffer.from(backupBuffer).toString('utf8'))
    } else if (typeof backupBuffer === 'string') {
      obj = JSON.parse(backupBuffer)
    } else if (backupBuffer && typeof backupBuffer === 'object') {
      obj = backupBuffer
    } else {
      throw new Error('Unsupported backup container type')
    }
  } catch (err) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', `Malformed cold backup envelope: ${err.message}`)
  }

  if (
    !obj ||
    obj.version !== 1 ||
    obj.alg !== 'scrypt-chacha20-poly1305' ||
    typeof obj.operatorId !== 'string' ||
    !obj.kdf ||
    typeof obj.saltHex !== 'string' ||
    typeof obj.ivHex !== 'string' ||
    typeof obj.authTagHex !== 'string' ||
    typeof obj.ciphertextBase64 !== 'string'
  ) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Missing required cold backup envelope fields')
  }
  return obj
}

async function restoreColdBackup({ backupBuffer, passphrase, targetDir }) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'passphrase must be a non-empty string')
  }
  if (typeof targetDir !== 'string' || !targetDir) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'targetDir must be a non-empty path')
  }

  const envelope = parseEnvelope(backupBuffer)
  const salt = Buffer.from(envelope.saltHex, 'hex')
  const iv = Buffer.from(envelope.ivHex, 'hex')
  const authTag = Buffer.from(envelope.authTagHex, 'hex')
  const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64')

  if (salt.length !== SALT_LEN || iv.length !== IV_LEN || authTag.length !== AUTH_TAG_LEN) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Invalid cryptographic parameter lengths in cold backup')
  }

  const { N, r, p, keyLen } = envelope.kdf
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || keyLen !== KEY_LEN || N < 1024 || N > 1048576) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Invalid scrypt KDF parameters in cold backup')
  }

  const header = {
    version: envelope.version,
    alg: envelope.alg,
    operatorId: envelope.operatorId,
    kdf: envelope.kdf,
    saltHex: envelope.saltHex,
    ivHex: envelope.ivHex
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const key = crypto.scryptSync(passphrase, salt, KEY_LEN, { N, r, p })

  let plaintextBuf
  try {
    const decipher = crypto.createDecipheriv('chacha20-poly1305', key, iv, { authTagLength: AUTH_TAG_LEN })
    decipher.setAuthTag(authTag)
    decipher.setAAD(aad, { plaintextLength: ciphertext.length })
    plaintextBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw new ColdBackupError('DECRYPTION_FAILED', 'Cold backup AEAD decryption failed: wrong passphrase or tampered archive')
  }

  let snapshot
  try {
    snapshot = JSON.parse(plaintextBuf.toString('utf8'))
  } catch (err) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', `Corrupted cold backup snapshot JSON: ${err.message}`)
  }

  if (!snapshot || !Array.isArray(snapshot.dirs) || !Array.isArray(snapshot.files)) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Invalid cold backup snapshot structure')
  }

  const decodedFiles = []
  const filesMeta = []
  for (const entry of snapshot.files) {
    const safeRel = assertSafeRelativePosixPath(entry.path)
    const raw = Buffer.from(entry.contentBase64, 'base64')
    const actualSha = sha256Hex(raw)
    if (actualSha !== entry.sha256 || raw.length !== entry.size) {
      throw new ColdBackupError('FILE_DIGEST_MISMATCH', `SHA-256 verification failed for ${safeRel}`)
    }
    decodedFiles.push({ relPath: safeRel, raw })
    filesMeta.push({ path: entry.path, size: entry.size, sha256: entry.sha256 })
  }

  const expectedManifestSha = sha256Hex(
    Buffer.from(
      canonicalJson({
        operatorId: snapshot.operatorId,
        dirs: snapshot.dirs,
        files: filesMeta
      }),
      'utf8'
    )
  )
  if (expectedManifestSha !== snapshot.manifestSha256) {
    throw new ColdBackupError('MANIFEST_DIGEST_MISMATCH', 'Cold backup overall manifest SHA-256 mismatch')
  }

  const safeDirs = snapshot.dirs.map(assertSafeRelativePosixPath)

  await mkdir(targetDir, { recursive: true, mode: 0o700 })
  await chmod(targetDir, 0o700)

  for (const relDir of safeDirs) {
    const fullDir = path.join(targetDir, ...relDir.split('/'))
    await mkdir(fullDir, { recursive: true, mode: 0o700 })
    await chmod(fullDir, 0o700)
  }

  for (const file of decodedFiles) {
    const fullPath = path.join(targetDir, ...file.relPath.split('/'))
    const parentDir = path.dirname(fullPath)
    await mkdir(parentDir, { recursive: true, mode: 0o700 })
    await chmod(parentDir, 0o700)
    await writeFile(fullPath, file.raw, { mode: 0o600 })
  }

  return {
    operatorId: snapshot.operatorId,
    fileCount: decodedFiles.length,
    manifestSha256: snapshot.manifestSha256,
    targetDir
  }
}

module.exports = {
  ColdBackupError,
  createColdBackup,
  restoreColdBackup
}
