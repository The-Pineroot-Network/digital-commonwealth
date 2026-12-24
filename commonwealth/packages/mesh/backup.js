'use strict'

const crypto = require('node:crypto')
const { chmod, mkdir, open, readdir, rename, rm, stat, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { canonicalJson } = require('./contact_bundle')

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 }
const KEY_LEN = 32
const SALT_LEN = 16
const IV_LEN = 12
const AUTH_TAG_LEN = 16

// Version 2 container: MAGIC, u32 header length, header JSON, then sealed frames.
// Each frame holds FRAME_LEN bytes of the record stream (the last may hold fewer) plus its own tag,
// so an archive of any size is written and read with a few megabytes of memory.
// The key is fresh for each archive (random salt), and the nonce is the frame number plus a last-frame flag.
// Reordered, dropped or cut-off frames fail to open.
const MAGIC = Buffer.from('CWBACKUP2\n')
const ALG_V2 = 'scrypt-chacha20-poly1305-frames'
const FRAME_LEN = 1024 * 1024
const MAX_JSON_LEN = 64 * 1024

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
  for (const entry of await readdir(currentDir, { withFileTypes: true })) {
    const absPath = path.join(currentDir, entry.name)
    const relPath = path.relative(rootDir, absPath).split(path.sep).join('/')
    if (entry.isDirectory()) {
      dirs.push(relPath)
      await walkDirectory(rootDir, absPath, dirs, files)
    } else if (entry.isFile()) {
      files.push(relPath)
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

function u32(value) {
  const buf = Buffer.alloc(4)
  buf.writeUInt32BE(value)
  return buf
}

function frameNonce(index, last) {
  const nonce = Buffer.alloc(IV_LEN)
  nonce[0] = last ? 1 : 0
  nonce.writeBigUInt64BE(BigInt(index), 4)
  return nonce
}

class FrameWriter {
  constructor(handle, key, aad) {
    this.handle = handle
    this.key = key
    this.aad = aad
    this.index = 0
    this.buf = Buffer.allocUnsafe(FRAME_LEN)
    this.len = 0
  }

  async write(data) {
    let offset = 0
    while (offset < data.length) {
      if (this.len === FRAME_LEN) await this.seal(false)
      const copied = data.copy(this.buf, this.len, offset)
      this.len += copied
      offset += copied
    }
  }

  async writeJson(value) {
    const json = Buffer.from(JSON.stringify(value), 'utf8')
    await this.write(Buffer.concat([u32(json.length), json]))
  }

  async seal(last) {
    const cipher = crypto.createCipheriv('chacha20-poly1305', this.key, frameNonce(this.index++, last), {
      authTagLength: AUTH_TAG_LEN
    })
    cipher.setAAD(this.aad, { plaintextLength: this.len })
    const sealed = Buffer.concat([cipher.update(this.buf.subarray(0, this.len)), cipher.final(), cipher.getAuthTag()])
    await this.handle.appendFile(sealed)
    this.len = 0
  }
}

async function writeFileRecord(writer, sourceDir, relPath) {
  await writer.writeJson({ file: relPath })
  const hash = crypto.createHash('sha256')
  const chunk = Buffer.allocUnsafe(FRAME_LEN)
  const handle = await open(path.join(sourceDir, ...relPath.split('/')), 'r')
  let size = 0
  try {
    while (true) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (bytesRead === 0) break
      const data = chunk.subarray(0, bytesRead)
      hash.update(data)
      size += bytesRead
      await writer.write(u32(bytesRead))
      await writer.write(data)
    }
  } finally {
    await handle.close()
  }
  await writer.write(u32(0))
  const sha256 = hash.digest('hex')
  await writer.writeJson({ size, sha256 })
  return { path: relPath, size, sha256 }
}

async function createColdBackup({ sourceDir, outFile, passphrase, operatorId }) {
  if (typeof sourceDir !== 'string' || !sourceDir) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'sourceDir must be a non-empty path')
  }
  if (typeof outFile !== 'string' || !outFile) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'outFile must be a non-empty path')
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
  files.sort()

  const salt = crypto.randomBytes(SALT_LEN)
  const key = crypto.scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS)
  const header = Buffer.from(
    canonicalJson({
      version: 2,
      alg: ALG_V2,
      operatorId,
      createdAt: new Date().toISOString(),
      kdf: { ...SCRYPT_PARAMS, keyLen: KEY_LEN },
      saltHex: salt.toString('hex'),
      frameLen: FRAME_LEN
    }),
    'utf8'
  )
  if (header.length > MAX_JSON_LEN) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'operatorId is too long')
  }
  const prefix = Buffer.concat([MAGIC, u32(header.length), header])

  // The archive gets its final name only once it is complete.
  await mkdir(path.dirname(outFile), { recursive: true, mode: 0o700 })
  const partial = `${outFile}.${crypto.randomBytes(6).toString('hex')}.partial`
  try {
    const handle = await open(partial, 'wx', 0o600)
    let manifestSha256
    let bytes
    try {
      await handle.appendFile(prefix)
      const writer = new FrameWriter(handle, key, prefix)
      for (const dir of dirs) await writer.writeJson({ dir })
      const filesMeta = []
      for (const file of files) filesMeta.push(await writeFileRecord(writer, sourceDir, file))
      manifestSha256 = manifestDigest(operatorId, dirs, filesMeta)
      await writer.writeJson({ end: true, manifestSha256 })
      await writer.seal(true)
      await handle.sync()
      bytes = (await handle.stat()).size
    } finally {
      await handle.close()
    }
    await rename(partial, outFile)
    return { operatorId, outFile, bytes, fileCount: files.length, manifestSha256 }
  } catch (err) {
    await rm(partial, { force: true })
    throw err
  }
}

function manifestDigest(operatorId, dirs, files) {
  return sha256Hex(Buffer.from(canonicalJson({ operatorId, dirs, files }), 'utf8'))
}

async function readExactly(handle, position, length) {
  const buf = Buffer.allocUnsafe(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await handle.read(buf, done, length - done, position + done)
    if (bytesRead === 0) throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Cold backup archive ended early')
    done += bytesRead
  }
  return buf
}

function parseJson(buf, what) {
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch (err) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', `Malformed cold backup ${what}: ${err.message}`)
  }
}

async function openV2(handle, passphrase) {
  const { size } = await handle.stat()
  const headerLen = (await readExactly(handle, MAGIC.length, 4)).readUInt32BE()
  if (headerLen > MAX_JSON_LEN) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Cold backup header is too long')
  }
  const prefix = await readExactly(handle, 0, MAGIC.length + 4 + headerLen)
  const header = parseJson(prefix.subarray(MAGIC.length + 4), 'header')
  if (
    !header ||
    header.version !== 2 ||
    header.alg !== ALG_V2 ||
    header.frameLen !== FRAME_LEN ||
    typeof header.operatorId !== 'string' ||
    typeof header.saltHex !== 'string' ||
    !header.kdf
  ) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Missing required cold backup header fields')
  }
  const salt = Buffer.from(header.saltHex, 'hex')
  if (salt.length !== SALT_LEN) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Invalid salt length in cold backup')
  }
  const { N, r, p, keyLen } = header.kdf
  if (N !== SCRYPT_PARAMS.N || r !== SCRYPT_PARAMS.r || p !== SCRYPT_PARAMS.p || keyLen !== KEY_LEN) {
    throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Invalid scrypt KDF parameters in cold backup')
  }
  const key = crypto.scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS)
  return { handle, size, key, aad: prefix, operatorId: header.operatorId }
}

class FrameReader {
  constructor({ handle, size, key, aad }) {
    Object.assign(this, { handle, size, key, aad })
    this.position = aad.length
    this.index = 0
    this.frame = Buffer.alloc(0)
    this.offset = 0
  }

  get atEnd() {
    return this.offset === this.frame.length && this.index > 0 && this.position === this.size
  }

  async nextFrame() {
    const length = Math.min(FRAME_LEN + AUTH_TAG_LEN, this.size - this.position)
    if (length < AUTH_TAG_LEN) {
      throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Cold backup archive ended early')
    }
    const sealed = await readExactly(this.handle, this.position, length)
    this.position += length
    const ciphertext = sealed.subarray(0, length - AUTH_TAG_LEN)
    try {
      const nonce = frameNonce(this.index++, this.position === this.size)
      const decipher = crypto.createDecipheriv('chacha20-poly1305', this.key, nonce, { authTagLength: AUTH_TAG_LEN })
      decipher.setAuthTag(sealed.subarray(length - AUTH_TAG_LEN))
      decipher.setAAD(this.aad, { plaintextLength: ciphertext.length })
      this.frame = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    } catch {
      throw new ColdBackupError(
        'DECRYPTION_FAILED',
        'Cold backup AEAD decryption failed: wrong passphrase, or a tampered or cut-off archive'
      )
    }
    this.offset = 0
  }

  async read(length) {
    const parts = []
    let missing = length
    while (missing > 0) {
      if (this.offset === this.frame.length) await this.nextFrame()
      const part = this.frame.subarray(this.offset, this.offset + missing)
      this.offset += part.length
      missing -= part.length
      parts.push(part)
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
  }

  async readLength(max) {
    const length = (await this.read(4)).readUInt32BE()
    if (length > max) throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Cold backup record is too long')
    return length
  }

  async readJson() {
    return parseJson(await this.read(await this.readLength(MAX_JSON_LEN)), 'record')
  }
}

// Reads the whole archive and checks each tag and digest. Writes files only when targetDir is given.
async function readV2(archive, targetDir = null) {
  const reader = new FrameReader(archive)
  const dirs = []
  const files = []
  while (true) {
    const record = await reader.readJson()
    if (record && typeof record.dir === 'string') {
      const relDir = assertSafeRelativePosixPath(record.dir)
      dirs.push(record.dir)
      if (targetDir) await makePrivateDir(path.join(targetDir, ...relDir.split('/')))
    } else if (record && typeof record.file === 'string') {
      const relPath = assertSafeRelativePosixPath(record.file)
      files.push(await readFileRecord(reader, record.file, targetDir && path.join(targetDir, ...relPath.split('/'))))
    } else if (record && record.end === true) {
      const manifestSha256 = manifestDigest(archive.operatorId, dirs, files)
      if (record.manifestSha256 !== manifestSha256) {
        throw new ColdBackupError('MANIFEST_DIGEST_MISMATCH', 'Cold backup overall manifest SHA-256 mismatch')
      }
      if (!reader.atEnd) {
        throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Unexpected data after the end of the cold backup')
      }
      return { fileCount: files.length, manifestSha256 }
    } else {
      throw new ColdBackupError('INVALID_BACKUP_FORMAT', 'Unknown cold backup record')
    }
  }
}

async function readFileRecord(reader, recordPath, fullPath) {
  const hash = crypto.createHash('sha256')
  let size = 0
  let out = null
  if (fullPath) {
    await makePrivateDir(path.dirname(fullPath))
    out = await open(fullPath, 'w', 0o600)
  }
  try {
    while (true) {
      const length = await reader.readLength(FRAME_LEN)
      if (length === 0) break
      const data = await reader.read(length)
      hash.update(data)
      size += length
      if (out) await out.appendFile(data)
    }
  } finally {
    if (out) await out.close()
  }
  const sha256 = hash.digest('hex')
  const expected = await reader.readJson()
  if (!expected || expected.sha256 !== sha256 || expected.size !== size) {
    throw new ColdBackupError('FILE_DIGEST_MISMATCH', `SHA-256 verification failed for ${recordPath}`)
  }
  return { path: recordPath, size, sha256 }
}

async function makePrivateDir(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
}

async function restoreColdBackup({ backupFile, passphrase, targetDir }) {
  if (typeof backupFile !== 'string' || !backupFile) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'backupFile must be a non-empty path')
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'passphrase must be a non-empty string')
  }
  if (typeof targetDir !== 'string' || !targetDir) {
    throw new ColdBackupError('INVALID_ARGUMENT', 'targetDir must be a non-empty path')
  }

  const handle = await open(backupFile, 'r')
  try {
    const start = Buffer.alloc(MAGIC.length)
    await handle.read(start, 0, start.length, 0)
    if (!start.equals(MAGIC)) {
      return await restoreV1({ backupBuffer: await handle.readFile(), passphrase, targetDir })
    }
    const archive = await openV2(handle, passphrase)
    await readV2(archive)
    await makePrivateDir(targetDir)
    const { fileCount, manifestSha256 } = await readV2(archive, targetDir)
    return { operatorId: archive.operatorId, fileCount, manifestSha256, targetDir }
  } finally {
    await handle.close()
  }
}

// Version 1 archives are one JSON envelope. Nothing writes them any more, because Node.js caps a string near 512 MiB.
function parseEnvelope(backupBuffer) {
  let obj
  try {
    obj = JSON.parse(backupBuffer.toString('utf8'))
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

async function restoreV1({ backupBuffer, passphrase, targetDir }) {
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

  const expectedManifestSha = manifestDigest(snapshot.operatorId, snapshot.dirs, filesMeta)
  if (expectedManifestSha !== snapshot.manifestSha256) {
    throw new ColdBackupError('MANIFEST_DIGEST_MISMATCH', 'Cold backup overall manifest SHA-256 mismatch')
  }

  const safeDirs = snapshot.dirs.map(assertSafeRelativePosixPath)

  await makePrivateDir(targetDir)
  for (const relDir of safeDirs) {
    await makePrivateDir(path.join(targetDir, ...relDir.split('/')))
  }
  for (const file of decodedFiles) {
    const fullPath = path.join(targetDir, ...file.relPath.split('/'))
    await makePrivateDir(path.dirname(fullPath))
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
