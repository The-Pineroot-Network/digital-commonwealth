'use strict';

const {
  canonicalJson,
  sha256Hex,
  toExactBuffer,
  ed25519KeypairFromSeed,
  signRawEd25519,
  verifyRawEd25519,
  signDomain,
  verifyDomain
} = require('../../packages/charter');
const { SDK_PUBLISH_DOMAIN } = require('../../packages/sdk');
const { BridgePolicyError, BridgeVerificationError } = require('../errors');

const URBIT_LINK_DOMAIN = 'cw:bridge:urbit-link:v1';
const URBIT_INBOUND_POST_DOMAIN = 'cw:bridge:urbit-inbound:v1';

const URBIT_PREFIXES = [
  'doz', 'mar', 'bin', 'wan', 'sam', 'lit', 'sig', 'hid', 'fid', 'lis', 'sog', 'dir', 'wac', 'sab', 'wis', 'sib',
  'rig', 'sol', 'dop', 'mod', 'fog', 'lid', 'hop', 'dar', 'dor', 'lor', 'hod', 'fol', 'rin', 'tog', 'sil', 'mir',
  'hol', 'pas', 'lac', 'rov', 'liv', 'dal', 'sat', 'lib', 'tab', 'han', 'tic', 'pid', 'tor', 'bol', 'fos', 'dot',
  'los', 'dil', 'for', 'pil', 'ram', 'tir', 'win', 'tad', 'bic', 'dif', 'roc', 'wid', 'bis', 'das', 'mid', 'lop',
  'ril', 'nar', 'dap', 'mol', 'san', 'loc', 'nov', 'sit', 'nid', 'tip', 'sic', 'rop', 'wit', 'nat', 'pan', 'min',
  'rit', 'pod', 'mot', 'tam', 'tol', 'sav', 'pos', 'nap', 'nop', 'som', 'fin', 'fon', 'ban', 'mor', 'wor', 'sip',
  'ron', 'nor', 'bot', 'wic', 'soc', 'wat', 'dol', 'mag', 'pic', 'dav', 'bid', 'bal', 'tim', 'tas', 'mal', 'lig',
  'siv', 'tag', 'pad', 'sal', 'div', 'dac', 'tan', 'sid', 'fab', 'tar', 'mon', 'ran', 'nis', 'wol', 'mis', 'pal',
  'las', 'dis', 'map', 'rab', 'tob', 'rol', 'lat', 'lon', 'nod', 'nav', 'fig', 'nom', 'nib', 'pag', 'sop', 'ral',
  'bil', 'had', 'doc', 'rid', 'moc', 'pac', 'rav', 'rip', 'fal', 'tod', 'til', 'tin', 'hap', 'mic', 'fan', 'pat',
  'tac', 'lab', 'mog', 'sim', 'son', 'pin', 'lom', 'ric', 'tap', 'fir', 'has', 'bos', 'bat', 'poc', 'hac', 'tid',
  'hav', 'sap', 'lin', 'dib', 'hos', 'dab', 'bit', 'bar', 'rac', 'par', 'lod', 'dos', 'bor', 'toc', 'hil', 'mac',
  'tom', 'dig', 'fil', 'fas', 'mit', 'hob', 'har', 'mig', 'hin', 'rad', 'mas', 'hal', 'rag', 'lag', 'fad', 'top',
  'mop', 'hab', 'nil', 'nos', 'mil', 'fop', 'fam', 'dat', 'nol', 'din', 'hat', 'nac', 'ris', 'fot', 'rib', 'hoc',
  'nim', 'lar', 'fit', 'wal', 'rap', 'sar', 'nal', 'mos', 'lan', 'don', 'dan', 'lad', 'dov', 'riv', 'bac', 'pol',
  'lap', 'tal', 'pit', 'nam', 'bon', 'ros', 'ton', 'fod', 'pon', 'sov', 'noc', 'sor', 'lav', 'mat', 'mip', 'fip'
];

const URBIT_SUFFIXES = [
  'zod', 'nec', 'bud', 'wes', 'sev', 'per', 'sut', 'let', 'ful', 'pen', 'syt', 'dur', 'wep', 'ser', 'wyl', 'sun',
  'ryp', 'syx', 'dyr', 'nup', 'heb', 'peg', 'lup', 'dep', 'dys', 'put', 'lug', 'hec', 'ryt', 'tyv', 'syd', 'nex',
  'lun', 'mep', 'lut', 'sep', 'pes', 'del', 'sul', 'ped', 'tem', 'led', 'tul', 'met', 'wen', 'byn', 'hex', 'feb',
  'pyl', 'dul', 'het', 'mev', 'rut', 'tyl', 'wyd', 'tep', 'bes', 'dex', 'sef', 'wyc', 'bur', 'der', 'nep', 'pur',
  'rys', 'reb', 'den', 'nut', 'sub', 'pet', 'rul', 'syn', 'reg', 'tyd', 'sup', 'sem', 'wyn', 'rec', 'meg', 'net',
  'sec', 'mul', 'nym', 'tev', 'web', 'sum', 'mut', 'nyx', 'rex', 'teb', 'fus', 'hep', 'ben', 'mus', 'wyx', 'sym',
  'sel', 'ruc', 'dec', 'wex', 'syr', 'wet', 'dyl', 'myn', 'mes', 'det', 'bet', 'bel', 'tux', 'tug', 'myr', 'pel',
  'syp', 'ter', 'meb', 'set', 'dut', 'deg', 'tex', 'sur', 'fel', 'tud', 'nux', 'rux', 'ren', 'wyt', 'nub', 'med',
  'lyt', 'dus', 'neb', 'rum', 'tyn', 'seg', 'lyx', 'pun', 'res', 'red', 'fun', 'rev', 'ref', 'mec', 'ted', 'rus',
  'bex', 'leb', 'dux', 'ryn', 'num', 'pyx', 'ryg', 'ryx', 'fep', 'tyr', 'tus', 'tyc', 'leg', 'nem', 'fer', 'mer',
  'ten', 'lus', 'nus', 'syl', 'tec', 'mex', 'pub', 'rym', 'tuc', 'fyl', 'lep', 'deb', 'ber', 'mug', 'hut', 'tun',
  'byl', 'sud', 'pem', 'dev', 'lur', 'def', 'bus', 'bep', 'run', 'mel', 'pex', 'dyt', 'byt', 'typ', 'lev', 'myl',
  'wed', 'duc', 'fur', 'fex', 'nul', 'luc', 'len', 'ner', 'lex', 'rup', 'ned', 'lec', 'ryd', 'lyd', 'fen', 'wel',
  'nyd', 'hus', 'rel', 'rud', 'nes', 'hes', 'fet', 'des', 'ret', 'dun', 'ler', 'nyr', 'seb', 'hul', 'ryl', 'lud',
  'rem', 'lys', 'fyn', 'wer', 'ryc', 'sug', 'nys', 'nyl', 'lyn', 'dyn', 'dem', 'lux', 'fed', 'sed', 'bec', 'mun',
  'lyr', 'tes', 'mud', 'nyt', 'byr', 'sen', 'weg', 'fyr', 'mur', 'tel', 'rep', 'teg', 'pec', 'nel', 'nev', 'fes'
];

const PRE_SET = new Set(URBIT_PREFIXES);
const SUF_SET = new Set(URBIT_SUFFIXES);

function isSufSyllable(word) {
  return typeof word === 'string' && word.length === 3 && SUF_SET.has(word);
}

function isPreSufWord(word) {
  return (
    typeof word === 'string' &&
    word.length === 6 &&
    PRE_SET.has(word.slice(0, 3)) &&
    SUF_SET.has(word.slice(3, 6))
  );
}

/**
 * Validate Urbit @p phonemic ship syntax (galaxies, stars, planets, moons, comets).
 */
function isValidPatp(patp) {
  if (typeof patp !== 'string' || !patp.startsWith('~') || patp.length < 4) {
    return false;
  }
  const body = patp.slice(1);
  if (!/^[a-z-]+$/.test(body)) {
    return false;
  }

  const sections = body.split('--');
  if (sections.length === 1) {
    const words = sections[0].split('-');
    if (words.some((w) => w.length === 0)) {
      return false;
    }
    if (words.length === 1) {
      return isSufSyllable(words[0]) || isPreSufWord(words[0]);
    }
    if (words.length === 2) {
      return isPreSufWord(words[0]) && isPreSufWord(words[1]);
    }
    if (words.length === 3 || words.length === 4) {
      return (
        (isSufSyllable(words[0]) || isPreSufWord(words[0])) &&
        words.slice(1).every(isPreSufWord)
      );
    }
    return false;
  }

  if (sections.length === 2) {
    const left = sections[0].split('-');
    const right = sections[1].split('-');
    if (left.some((w) => w.length === 0) || right.some((w) => w.length === 0)) {
      return false;
    }
    if (right.length !== 4 || !right.every(isPreSufWord)) {
      return false;
    }
    if (left.length < 1 || left.length > 4) {
      return false;
    }
    return (isSufSyllable(left[0]) || isPreSufWord(left[0])) && left.slice(1).every(isPreSufWord);
  }

  return false;
}

function normalizeHex32(value, label) {
  return toExactBuffer(value, 32, label).toString('hex');
}

function buildPublishSignable(entry) {
  return {
    appId: entry.appId,
    authorId: entry.authorId,
    authorPub: entry.authorPub,
    feedName: entry.feedName,
    content: entry.content,
    contentSha256: entry.contentSha256,
    metadata: entry.metadata || {},
    publishedAt: entry.publishedAt
  };
}

/**
 * Create a bidirectional Ed25519 attestation linking a Commonwealth member identity and an Urbit @p ship.
 */
function createShipLinkAttestation({
  memberIdentity,
  shipPatp,
  shipLife = 1,
  shipEd25519SeedHex,
  shipEd25519PubHex = null,
  now = Math.floor(Date.now() / 1000)
} = {}) {
  if (!memberIdentity || typeof memberIdentity !== 'object') {
    throw new TypeError('memberIdentity is required');
  }
  if (typeof memberIdentity.id !== 'string' || memberIdentity.id.length === 0) {
    throw new TypeError('memberIdentity.id is required');
  }
  if (typeof memberIdentity.label !== 'string' || memberIdentity.label.length === 0) {
    throw new TypeError('memberIdentity.label is required');
  }
  const memberPriv = memberIdentity.ed25519SeedHex || memberIdentity.seedHex || memberIdentity.ed25519Priv;
  if (!memberPriv) {
    throw new TypeError('memberIdentity.ed25519SeedHex is required');
  }
  const cwPubHex = normalizeHex32(memberIdentity.ed25519Pub, 'memberIdentity.ed25519Pub');

  if (!isValidPatp(shipPatp)) {
    throw new BridgePolicyError(`Invalid Urbit @p ship name: "${shipPatp}"`, 'INVALID_PATP');
  }
  if (!Number.isInteger(shipLife) || shipLife < 1) {
    throw new TypeError('shipLife must be a positive integer');
  }
  if (!Number.isInteger(now) || now < 0) {
    throw new TypeError('now must be a non-negative integer timestamp');
  }

  const shipKp = ed25519KeypairFromSeed(shipEd25519SeedHex);
  const resolvedShipPub = shipEd25519PubHex
    ? normalizeHex32(shipEd25519PubHex, 'shipEd25519PubHex')
    : shipKp.publicKeyHex;
  if (resolvedShipPub !== shipKp.publicKeyHex) {
    throw new BridgeVerificationError(
      'shipEd25519PubHex does not match shipEd25519SeedHex',
      'SHIP_KEY_MISMATCH'
    );
  }

  const payload = {
    version: 1,
    memberId: memberIdentity.id,
    memberLabel: memberIdentity.label,
    commonwealthEd25519Pub: cwPubHex,
    shipPatp,
    shipLife,
    shipEd25519Pub: resolvedShipPub,
    linkedAt: now
  };

  const signedMessageUtf8 = `${URBIT_LINK_DOMAIN}\n${canonicalJson(payload)}`;
  const commonwealthSignature = signDomain(URBIT_LINK_DOMAIN, payload, memberPriv);
  const shipSignature = signRawEd25519(
    Buffer.from(signedMessageUtf8, 'utf8'),
    shipEd25519SeedHex
  );

  return {
    ...payload,
    domain: URBIT_LINK_DOMAIN,
    signedMessageUtf8,
    commonwealthSignature,
    shipSignature
  };
}

/**
 * Verify both the Commonwealth Ed25519 signature and Urbit ship Ed25519 signature on a ship link attestation.
 */
function verifyShipLinkAttestation(attestation) {
  if (!attestation || typeof attestation !== 'object' || Array.isArray(attestation)) {
    throw new BridgeVerificationError('Ship link attestation must be an object', 'MALFORMED_ATTESTATION');
  }
  if (attestation.version !== 1) {
    throw new BridgeVerificationError(`Unsupported attestation version: ${attestation.version}`, 'UNSUPPORTED_ATTESTATION_VERSION');
  }
  if (!isValidPatp(attestation.shipPatp)) {
    throw new BridgeVerificationError(`Invalid Urbit @p ship name in attestation: "${attestation.shipPatp}"`, 'INVALID_PATP');
  }
  if (
    typeof attestation.memberId !== 'string' ||
    attestation.memberId.length === 0 ||
    typeof attestation.memberLabel !== 'string' ||
    attestation.memberLabel.length === 0 ||
    !Number.isInteger(attestation.shipLife) ||
    attestation.shipLife < 1 ||
    !Number.isInteger(attestation.linkedAt) ||
    attestation.linkedAt < 0 ||
    typeof attestation.commonwealthSignature !== 'string' ||
    typeof attestation.shipSignature !== 'string'
  ) {
    throw new BridgeVerificationError('Ship link attestation is missing required fields', 'MALFORMED_ATTESTATION');
  }

  let cwPubHex;
  let shipPubHex;
  try {
    cwPubHex = normalizeHex32(attestation.commonwealthEd25519Pub, 'commonwealthEd25519Pub');
    shipPubHex = normalizeHex32(attestation.shipEd25519Pub, 'shipEd25519Pub');
  } catch (err) {
    throw new BridgeVerificationError(err.message, 'MALFORMED_ATTESTATION_KEY');
  }

  const payload = {
    version: 1,
    memberId: attestation.memberId,
    memberLabel: attestation.memberLabel,
    commonwealthEd25519Pub: cwPubHex,
    shipPatp: attestation.shipPatp,
    shipLife: attestation.shipLife,
    shipEd25519Pub: shipPubHex,
    linkedAt: attestation.linkedAt
  };

  const expectedUtf8 = `${URBIT_LINK_DOMAIN}\n${canonicalJson(payload)}`;
  if (
    attestation.signedMessageUtf8 !== undefined &&
    attestation.signedMessageUtf8 !== expectedUtf8
  ) {
    throw new BridgeVerificationError(
      'Attestation signedMessageUtf8 does not match canonical payload',
      'ATTESTATION_PAYLOAD_MISMATCH'
    );
  }

  if (!verifyDomain(URBIT_LINK_DOMAIN, payload, attestation.commonwealthSignature, cwPubHex)) {
    throw new BridgeVerificationError(
      'Commonwealth Ed25519 signature verification failed on ship link attestation',
      'INVALID_COMMONWEALTH_SIGNATURE'
    );
  }

  if (!verifyRawEd25519(Buffer.from(expectedUtf8, 'utf8'), attestation.shipSignature, shipPubHex)) {
    throw new BridgeVerificationError(
      'Urbit ship Ed25519 signature verification failed on ship link attestation',
      'INVALID_SHIP_SIGNATURE'
    );
  }

  return {
    valid: true,
    ...payload
  };
}

/**
 * Export an opt-in, non-private Commonwealth published entry to an Urbit %commonwealth-fact-v1 packet.
 */
function exportEntryToUrbitFact(publishedEntry, { charterLedger = null, linkedShipPatp = null } = {}) {
  if (!publishedEntry || typeof publishedEntry !== 'object' || Array.isArray(publishedEntry)) {
    throw new BridgeVerificationError('publishedEntry must be an object', 'MALFORMED_PUBLISHED_ENTRY');
  }

  if (linkedShipPatp !== null && linkedShipPatp !== undefined && !isValidPatp(linkedShipPatp)) {
    throw new BridgePolicyError(`Invalid linkedShipPatp: "${linkedShipPatp}"`, 'INVALID_PATP');
  }

  const metadata =
    publishedEntry.metadata && typeof publishedEntry.metadata === 'object'
      ? publishedEntry.metadata
      : {};

  if (
    publishedEntry.appId === 'cw_mail' ||
    metadata.nonIndexable === true ||
    metadata.visibility === 'private' ||
    metadata.urbitBridgeOptIn !== true
  ) {
    throw new BridgePolicyError(
      'Private, non-indexable, mail, or non-opt-in entries cannot be bridged to Urbit',
      'PRIVATE_ENTRY_URBIT_BRIDGE_FORBIDDEN'
    );
  }

  if (
    typeof publishedEntry.appId !== 'string' ||
    typeof publishedEntry.authorId !== 'string' ||
    typeof publishedEntry.authorPub !== 'string' ||
    typeof publishedEntry.feedName !== 'string' ||
    publishedEntry.content === undefined ||
    typeof publishedEntry.contentSha256 !== 'string' ||
    !Number.isInteger(publishedEntry.publishedAt) ||
    typeof publishedEntry.signature !== 'string'
  ) {
    throw new BridgeVerificationError('Published entry is missing required fields', 'MALFORMED_PUBLISHED_ENTRY');
  }

  if (sha256Hex(publishedEntry.content) !== publishedEntry.contentSha256) {
    throw new BridgeVerificationError('Published entry contentSha256 mismatch', 'CONTENT_DIGEST_MISMATCH');
  }

  const signable = buildPublishSignable(publishedEntry);
  if (!verifyDomain(SDK_PUBLISH_DOMAIN, signable, publishedEntry.signature, publishedEntry.authorPub)) {
    throw new BridgeVerificationError('Published entry Ed25519 signature invalid', 'INVALID_ENTRY_SIGNATURE');
  }

  if (charterLedger && charterLedger._initialized) {
    if (!charterLedger.isActiveMember(publishedEntry.authorId)) {
      throw new BridgePolicyError(
        `Author "${publishedEntry.authorId}" is not an active charter member`,
        'INACTIVE_CHARTER_MEMBER'
      );
    }
    const ledgerMember = charterLedger.getMember(publishedEntry.authorId);
    if (ledgerMember && ledgerMember.ed25519Pub !== publishedEntry.authorPub) {
      throw new BridgeVerificationError(
        'Published entry authorPub does not match charter ledger record',
        'CHARTER_PUBKEY_MISMATCH'
      );
    }
  }

  const signedMessageUtf8 = `${SDK_PUBLISH_DOMAIN}\n${canonicalJson(signable)}`;

  return {
    mark: 'commonwealth-fact-v1',
    authorId: publishedEntry.authorId,
    authorEd25519Pub: publishedEntry.authorPub,
    linkedShipPatp,
    feedName: publishedEntry.feedName,
    content: publishedEntry.content,
    contentSha256: publishedEntry.contentSha256,
    publishedAt: publishedEntry.publishedAt,
    signedMessageUtf8,
    ed25519SignatureHex: publishedEntry.signature
  };
}

/**
 * Verify a %commonwealth-fact-v1 packet using raw 32-byte Ed25519 verification (Hoon veri:ed:crypto compatible).
 */
function verifyUrbitFactSignature(fact) {
  if (
    !fact ||
    typeof fact !== 'object' ||
    fact.mark !== 'commonwealth-fact-v1' ||
    typeof fact.signedMessageUtf8 !== 'string' ||
    typeof fact.ed25519SignatureHex !== 'string' ||
    typeof fact.authorEd25519Pub !== 'string' ||
    fact.content === undefined ||
    typeof fact.contentSha256 !== 'string'
  ) {
    return false;
  }

  if (sha256Hex(fact.content) !== fact.contentSha256) {
    return false;
  }

  const prefix = `${SDK_PUBLISH_DOMAIN}\n`;
  if (!fact.signedMessageUtf8.startsWith(prefix)) {
    return false;
  }

  try {
    const parsed = JSON.parse(fact.signedMessageUtf8.slice(prefix.length));
    if (
      !parsed ||
      parsed.contentSha256 !== fact.contentSha256 ||
      parsed.authorPub !== fact.authorEd25519Pub ||
      parsed.authorId !== fact.authorId
    ) {
      return false;
    }
  } catch {
    return false;
  }

  return verifyRawEd25519(
    Buffer.from(fact.signedMessageUtf8, 'utf8'),
    fact.ed25519SignatureHex,
    fact.authorEd25519Pub
  );
}

/**
 * Create a raw Ed25519-signed inbound message originating from an Urbit ship.
 */
function createUrbitInboundPost({
  shipPatp,
  shipEd25519SeedHex,
  channelSlug,
  text,
  timestamp = Math.floor(Date.now() / 1000)
} = {}) {
  if (!isValidPatp(shipPatp)) {
    throw new BridgePolicyError(`Invalid Urbit @p ship name: "${shipPatp}"`, 'INVALID_PATP');
  }
  if (typeof channelSlug !== 'string' || channelSlug.trim().length === 0) {
    throw new TypeError('channelSlug must be a non-empty string');
  }
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  if (!Number.isInteger(timestamp) || timestamp < 0) {
    throw new TypeError('timestamp must be a non-negative integer');
  }

  const shipKp = ed25519KeypairFromSeed(shipEd25519SeedHex);
  const payload = {
    version: 1,
    shipPatp,
    shipEd25519Pub: shipKp.publicKeyHex,
    channelSlug: channelSlug.trim(),
    text,
    timestamp
  };
  const signedMessageUtf8 = `${URBIT_INBOUND_POST_DOMAIN}\n${canonicalJson(payload)}`;
  const signature = signRawEd25519(
    Buffer.from(signedMessageUtf8, 'utf8'),
    shipEd25519SeedHex
  );

  return {
    ...payload,
    domain: URBIT_INBOUND_POST_DOMAIN,
    signature
  };
}

function resolveAttestationForShip(shipPatp, shipLinkAttestations) {
  if (!shipLinkAttestations) {
    return null;
  }
  if (shipLinkAttestations instanceof Map) {
    return shipLinkAttestations.get(shipPatp) || null;
  }
  if (Array.isArray(shipLinkAttestations)) {
    return shipLinkAttestations.find((att) => att && att.shipPatp === shipPatp) || null;
  }
  if (typeof shipLinkAttestations === 'object') {
    return shipLinkAttestations[shipPatp] || null;
  }
  return null;
}

/**
 * Verify an inbound Urbit ship post against verified ship-link attestations and attribute it to the Commonwealth member.
 */
function verifyAndIngestUrbitPost({ post, shipLinkAttestations } = {}) {
  if (!post || typeof post !== 'object' || Array.isArray(post)) {
    throw new BridgeVerificationError('Inbound post must be an object', 'MALFORMED_INBOUND_POST');
  }
  if (
    !isValidPatp(post.shipPatp) ||
    typeof post.channelSlug !== 'string' ||
    post.channelSlug.trim().length === 0 ||
    typeof post.text !== 'string' ||
    !Number.isInteger(post.timestamp) ||
    typeof post.signature !== 'string'
  ) {
    throw new BridgeVerificationError('Inbound post is missing required fields', 'MALFORMED_INBOUND_POST');
  }

  const attestation = resolveAttestationForShip(post.shipPatp, shipLinkAttestations);
  if (!attestation) {
    throw new BridgeVerificationError(
      `No verified ship link attestation found for ${post.shipPatp}`,
      'MISSING_SHIP_ATTESTATION'
    );
  }

  const verifiedLink = verifyShipLinkAttestation(attestation);

  if (
    post.shipEd25519Pub !== undefined &&
    post.shipEd25519Pub.toLowerCase() !== verifiedLink.shipEd25519Pub
  ) {
    throw new BridgeVerificationError(
      'Inbound post shipEd25519Pub does not match attested ship key',
      'SHIP_PUBKEY_MISMATCH'
    );
  }

  const payload = {
    version: post.version || 1,
    shipPatp: post.shipPatp,
    shipEd25519Pub: verifiedLink.shipEd25519Pub,
    channelSlug: post.channelSlug.trim(),
    text: post.text,
    timestamp: post.timestamp
  };
  const signedMessageUtf8 = `${URBIT_INBOUND_POST_DOMAIN}\n${canonicalJson(payload)}`;

  if (
    !verifyRawEd25519(
      Buffer.from(signedMessageUtf8, 'utf8'),
      post.signature,
      verifiedLink.shipEd25519Pub
    )
  ) {
    throw new BridgeVerificationError(
      'Invalid Urbit ship Ed25519 signature on inbound post',
      'INVALID_INBOUND_POST_SIGNATURE'
    );
  }

  return {
    memberId: verifiedLink.memberId,
    memberLabel: verifiedLink.memberLabel,
    shipPatp: verifiedLink.shipPatp,
    commonwealthEd25519Pub: verifiedLink.commonwealthEd25519Pub,
    shipEd25519Pub: verifiedLink.shipEd25519Pub,
    channelSlug: payload.channelSlug,
    text: payload.text,
    timestamp: payload.timestamp
  };
}

module.exports = {
  URBIT_LINK_DOMAIN,
  URBIT_INBOUND_POST_DOMAIN,
  URBIT_PREFIXES,
  URBIT_SUFFIXES,
  isValidPatp,
  createShipLinkAttestation,
  verifyShipLinkAttestation,
  exportEntryToUrbitFact,
  verifyUrbitFactSignature,
  createUrbitInboundPost,
  verifyAndIngestUrbitPost
};
