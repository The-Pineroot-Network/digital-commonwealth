"""Minimal stdlib-only Holochain WebSocket, MessagePack and Ed25519 client."""

import base64
import hashlib
import hmac
import os
import socket
import struct
import time

# RFC 8032 Ed25519 curve constants.
_P = 2**255 - 19
_Q = 2**252 + 27742317777372353535851937790883648493
_D = (-121665 * pow(121666, -1, _P)) % _P
_I = pow(2, (_P - 1) // 4, _P)
_BY = (4 * pow(5, -1, _P)) % _P


def _xrecover(y):
    xx = (y * y - 1) * pow(_D * y * y + 1, -1, _P) % _P
    x = pow(xx, (_P + 3) // 8, _P)
    if (x * x - xx) % _P != 0:
        x = (x * _I) % _P
    if x % 2 != 0:
        x = _P - x
    return x


_BX = _xrecover(_BY)
_B = (_BX % _P, _BY % _P, 1, (_BX * _BY) % _P)
_ID = (0, 1, 1, 0)


def _edwards_add(p1, p2):
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = ((y1 - x1) * (y2 - x2)) % _P
    b = ((y1 + x1) * (y2 + x2)) % _P
    c = (t1 * 2 * _D * t2) % _P
    d = (z1 * 2 * z2) % _P
    e = (b - a) % _P
    f = (d - c) % _P
    g = (d + c) % _P
    h = (b + a) % _P
    return ((e * f) % _P, (g * h) % _P, (f * g) % _P, (e * h) % _P)


def _scalarmult(pt, e):
    res = _ID
    acc = pt
    while e > 0:
        if e & 1:
            res = _edwards_add(res, acc)
        acc = _edwards_add(acc, acc)
        e >>= 1
    return res


def _encode_point(pt):
    x, y, z, _ = pt
    zi = pow(z, -1, _P)
    x = (x * zi) % _P
    y = (y * zi) % _P
    bits = y | ((x & 1) << 255)
    return bits.to_bytes(32, 'little')


def _secret_scalar(seed):
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], 'little')
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def ed25519_keypair(seed=None):
    if seed is None:
        seed = os.urandom(32)
    a, _ = _secret_scalar(seed)
    pk = _encode_point(_scalarmult(_B, a))
    return seed, pk


def ed25519_sign(seed, pk, message):
    a, prefix = _secret_scalar(seed)
    r = int.from_bytes(hashlib.sha512(prefix + message).digest(), 'little') % _Q
    r_bytes = _encode_point(_scalarmult(_B, r))
    k = int.from_bytes(hashlib.sha512(r_bytes + pk + message).digest(), 'little') % _Q
    s = (r + k * a) % _Q
    return r_bytes + s.to_bytes(32, 'little')


def _decode_point(enc):
    if len(enc) != 32:
        raise ValueError('Invalid Ed25519 point length')
    y = int.from_bytes(enc, 'little') & ((1 << 255) - 1)
    if y >= _P:
        raise ValueError('Invalid Ed25519 y coordinate')
    x_sign = enc[31] >> 7
    xx = (y * y - 1) * pow(_D * y * y + 1, -1, _P) % _P
    if xx == 0:
        if x_sign != 0:
            raise ValueError('Invalid Ed25519 zero x sign')
        x = 0
    else:
        x = pow(xx, (_P + 3) // 8, _P)
        if (x * x - xx) % _P != 0:
            x = (x * _I) % _P
        if (x * x - xx) % _P != 0:
            raise ValueError('Point not on Ed25519 curve')
        if (x & 1) != x_sign:
            x = _P - x
    return (x, y, 1, (x * y) % _P)


def ed25519_verify(pk, message, sig):
    if len(pk) != 32 or len(sig) != 64:
        return False
    s = int.from_bytes(sig[32:], 'little')
    if s >= _Q:
        return False
    try:
        a_pt = _decode_point(pk)
        r_pt = _decode_point(sig[:32])
    except ValueError:
        return False
    k = int.from_bytes(hashlib.sha512(sig[:32] + pk + message).digest(), 'little') % _Q
    lhs = _encode_point(_scalarmult(_B, s))
    rhs = _encode_point(_edwards_add(r_pt, _scalarmult(a_pt, k)))
    return hmac.compare_digest(lhs, rhs)


def x25519(sk, u_bytes):
    if len(sk) != 32 or len(u_bytes) != 32:
        raise ValueError('X25519 requires 32-byte key inputs')
    k = bytearray(sk)
    k[0] &= 248
    k[31] &= 127
    k[31] |= 64
    k_int = int.from_bytes(k, 'little')

    u_arr = bytearray(u_bytes)
    u_arr[31] &= 127
    x_1 = int.from_bytes(u_arr, 'little') % _P
    x_2, z_2 = 1, 0
    x_3, z_3 = x_1, 1
    swap = 0
    for t in range(254, -1, -1):
        k_t = (k_int >> t) & 1
        swap ^= k_t
        if swap:
            x_2, x_3 = x_3, x_2
            z_2, z_3 = z_3, z_2
        swap = k_t
        a = (x_2 + z_2) % _P
        aa = (a * a) % _P
        b = (x_2 - z_2) % _P
        bb = (b * b) % _P
        e = (aa - bb) % _P
        c = (x_3 + z_3) % _P
        d = (x_3 - z_3) % _P
        da = (d * a) % _P
        cb = (c * b) % _P
        x_3 = pow(da + cb, 2, _P)
        z_3 = (x_1 * pow(da - cb, 2, _P)) % _P
        x_2 = (aa * bb) % _P
        z_2 = (e * (aa + 121665 * e)) % _P
    if swap:
        x_2, x_3 = x_3, x_2
        z_2, z_3 = z_3, z_2
    shared = ((x_2 * pow(z_2, _P - 2, _P)) % _P).to_bytes(32, 'little')
    if shared == b'\x00' * 32:
        raise ValueError('Rejected all-zero X25519 shared secret')
    return shared


def x25519_keypair(sk=None):
    if sk is None:
        sk = os.urandom(32)
    basepoint = b'\x09' + b'\x00' * 31
    return sk, x25519(sk, basepoint)


def hkdf_sha256(ikm, salt, info, length):
    prk = hmac.new(salt if salt else b'\x00' * 32, ikm, hashlib.sha256).digest()
    okm = bytearray()
    t = b''
    counter = 1
    while len(okm) < length:
        t = hmac.new(prk, t + info + bytes([counter]), hashlib.sha256).digest()
        okm.extend(t)
        counter += 1
    return bytes(okm[:length])


def _rotl32(v, c):
    return ((v << c) & 0xFFFFFFFF) | (v >> (32 - c))


def _quarter_round(state, a, b, c, d):
    state[a] = (state[a] + state[b]) & 0xFFFFFFFF
    state[d] = _rotl32(state[d] ^ state[a], 16)
    state[c] = (state[c] + state[d]) & 0xFFFFFFFF
    state[b] = _rotl32(state[b] ^ state[c], 12)
    state[a] = (state[a] + state[b]) & 0xFFFFFFFF
    state[d] = _rotl32(state[d] ^ state[a], 8)
    state[c] = (state[c] + state[d]) & 0xFFFFFFFF
    state[b] = _rotl32(state[b] ^ state[c], 7)


def _chacha20_block(key32, counter, nonce12):
    initial = list(
        struct.unpack('<4I8II3I', b'expand 32-byte k' + key32 + struct.pack('<I', counter) + nonce12)
    )
    working = list(initial)
    for _ in range(10):
        _quarter_round(working, 0, 4, 8, 12)
        _quarter_round(working, 1, 5, 9, 13)
        _quarter_round(working, 2, 6, 10, 14)
        _quarter_round(working, 3, 7, 11, 15)
        _quarter_round(working, 0, 5, 10, 15)
        _quarter_round(working, 1, 6, 11, 12)
        _quarter_round(working, 2, 7, 8, 13)
        _quarter_round(working, 3, 4, 9, 14)
    return struct.pack('<16I', *(((w + i) & 0xFFFFFFFF) for w, i in zip(working, initial)))


def _chacha20_xor(key32, counter, nonce12, data):
    out = bytearray(len(data))
    for offset in range(0, len(data), 64):
        block = _chacha20_block(key32, counter, nonce12)
        counter += 1
        chunk = data[offset:offset + 64]
        for i, b in enumerate(chunk):
            out[offset + i] = b ^ block[i]
    return bytes(out)


def _poly1305_mac(msg, key32):
    r = int.from_bytes(key32[:16], 'little') & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(key32[16:32], 'little')
    p = (1 << 130) - 5
    acc = 0
    for offset in range(0, len(msg), 16):
        chunk = msg[offset:offset + 16]
        n = int.from_bytes(chunk + b'\x01', 'little')
        acc = ((acc + n) * r) % p
    return ((acc + s) & ((1 << 128) - 1)).to_bytes(16, 'little')


def _pad16(data):
    return b'\x00' * ((-len(data)) % 16)


def chacha20_poly1305_encrypt(key32, nonce12, plaintext, aad=b''):
    otk = _chacha20_block(key32, 0, nonce12)[:32]
    ciphertext = _chacha20_xor(key32, 1, nonce12, plaintext)
    mac_data = (
        aad + _pad16(aad) + ciphertext + _pad16(ciphertext) + struct.pack('<QQ', len(aad), len(ciphertext))
    )
    return ciphertext, _poly1305_mac(mac_data, otk)


def chacha20_poly1305_decrypt(key32, nonce12, ciphertext, tag16, aad=b''):
    otk = _chacha20_block(key32, 0, nonce12)[:32]
    mac_data = (
        aad + _pad16(aad) + ciphertext + _pad16(ciphertext) + struct.pack('<QQ', len(aad), len(ciphertext))
    )
    expected = _poly1305_mac(mac_data, otk)
    if not hmac.compare_digest(expected, tag16):
        raise ValueError('ChaCha20-Poly1305 authentication failed')
    return _chacha20_xor(key32, 1, nonce12, ciphertext)


def seal_encrypted_payload(recipient_x25519_pk, plaintext, aad=b''):
    eph_sk, eph_pk = x25519_keypair()
    shared = x25519(eph_sk, recipient_x25519_pk)
    key = hkdf_sha256(shared, eph_pk + recipient_x25519_pk, b'commonwealth-e2ee-v1', 32)
    nonce = os.urandom(12)
    ciphertext, tag = chacha20_poly1305_encrypt(key, nonce, plaintext, aad)
    return eph_pk, nonce, ciphertext, tag


def open_encrypted_payload(recipient_x25519_sk, recipient_x25519_pk, eph_pk, nonce, ciphertext, tag, aad=b''):
    shared = x25519(recipient_x25519_sk, eph_pk)
    key = hkdf_sha256(shared, eph_pk + recipient_x25519_pk, b'commonwealth-e2ee-v1', 32)
    return chacha20_poly1305_decrypt(key, nonce, ciphertext, tag, aad)


def holo_dht_location(core32):
    digest = hashlib.blake2b(core32, digest_size=16).digest()
    return bytes(digest[i] ^ digest[i + 4] ^ digest[i + 8] ^ digest[i + 12] for i in range(4))


def agent_pubkey_from_ed25519(pk32):
    return b'\x84\x20\x24' + pk32 + holo_dht_location(pk32)


def decode_holohash(text):
    if not text.startswith('u'):
        raise ValueError(f'Invalid HoloHash: {text}')
    padded = text[1:] + '=' * ((4 - len(text[1:]) % 4) % 4)
    raw = base64.urlsafe_b64decode(padded)
    if len(raw) != 39:
        raise ValueError(f'Expected 39-byte HoloHash, got {len(raw)}')
    return raw


def encode_holohash(raw):
    return 'u' + base64.urlsafe_b64encode(raw).decode('ascii').rstrip('=')


def msgpack_encode(obj):
    if obj is None:
        return b'\xc0'
    if isinstance(obj, bool):
        return b'\xc3' if obj else b'\xc2'
    if isinstance(obj, int):
        if 0 <= obj <= 0x7F:
            return bytes([obj])
        if -32 <= obj < 0:
            return bytes([obj & 0xFF])
        if 0 <= obj <= 0xFF:
            return b'\xcc' + struct.pack('>B', obj)
        if 0 <= obj <= 0xFFFF:
            return b'\xcd' + struct.pack('>H', obj)
        if 0 <= obj <= 0xFFFFFFFF:
            return b'\xce' + struct.pack('>I', obj)
        if 0 <= obj <= 0xFFFFFFFFFFFFFFFF:
            return b'\xcf' + struct.pack('>Q', obj)
        if -128 <= obj < 0:
            return b'\xd0' + struct.pack('>b', obj)
        if -32768 <= obj < 0:
            return b'\xd1' + struct.pack('>h', obj)
        if -2147483648 <= obj < 0:
            return b'\xd2' + struct.pack('>i', obj)
        return b'\xd3' + struct.pack('>q', obj)
    if isinstance(obj, (bytes, bytearray)):
        raw = bytes(obj)
        n = len(raw)
        if n <= 0xFF:
            return b'\xc4' + bytes([n]) + raw
        if n <= 0xFFFF:
            return b'\xc5' + struct.pack('>H', n) + raw
        return b'\xc6' + struct.pack('>I', n) + raw
    if isinstance(obj, str):
        raw = obj.encode('utf-8')
        n = len(raw)
        if n <= 31:
            return bytes([0xA0 | n]) + raw
        if n <= 0xFF:
            return b'\xd9' + bytes([n]) + raw
        if n <= 0xFFFF:
            return b'\xda' + struct.pack('>H', n) + raw
        return b'\xdb' + struct.pack('>I', n) + raw
    if isinstance(obj, (list, tuple)):
        n = len(obj)
        if n <= 15:
            head = bytes([0x90 | n])
        elif n <= 0xFFFF:
            head = b'\xdc' + struct.pack('>H', n)
        else:
            head = b'\xdd' + struct.pack('>I', n)
        return head + b''.join(msgpack_encode(item) for item in obj)
    if isinstance(obj, dict):
        n = len(obj)
        if n <= 15:
            head = bytes([0x80 | n])
        elif n <= 0xFFFF:
            head = b'\xde' + struct.pack('>H', n)
        else:
            head = b'\xdf' + struct.pack('>I', n)
        return head + b''.join(msgpack_encode(k) + msgpack_encode(v) for k, v in obj.items())
    raise TypeError(f'Unsupported msgpack type: {type(obj).__name__}')


def _read_at(buf, pos, count):
    if pos + count > len(buf):
        raise ValueError('Truncated msgpack input')
    return buf[pos:pos + count], pos + count


def _decode_one(buf, pos):
    if pos >= len(buf):
        raise ValueError('Truncated msgpack input')
    b = buf[pos]
    pos += 1
    if b <= 0x7F:
        return b, pos
    if b >= 0xE0:
        return b - 256, pos
    if 0x80 <= b <= 0x8F:
        return _decode_map(buf, pos, b & 0x0F)
    if 0x90 <= b <= 0x9F:
        return _decode_array(buf, pos, b & 0x0F)
    if 0xA0 <= b <= 0xBF:
        raw, pos = _read_at(buf, pos, b & 0x1F)
        return raw.decode('utf-8'), pos
    if b == 0xC0:
        return None, pos
    if b == 0xC2:
        return False, pos
    if b == 0xC3:
        return True, pos
    if b in (0xC4, 0xC5, 0xC6):
        fmt = {0xC4: '>B', 0xC5: '>H', 0xC6: '>I'}[b]
        size = struct.calcsize(fmt)
        hdr, pos = _read_at(buf, pos, size)
        length = struct.unpack(fmt, hdr)[0]
        return _read_at(buf, pos, length)
    if b in (0xCC, 0xCD, 0xCE, 0xCF, 0xD0, 0xD1, 0xD2, 0xD3):
        fmt = {
            0xCC: '>B', 0xCD: '>H', 0xCE: '>I', 0xCF: '>Q',
            0xD0: '>b', 0xD1: '>h', 0xD2: '>i', 0xD3: '>q',
        }[b]
        raw, pos = _read_at(buf, pos, struct.calcsize(fmt))
        return struct.unpack(fmt, raw)[0], pos
    if b in (0xCA, 0xCB):
        fmt = '>f' if b == 0xCA else '>d'
        raw, pos = _read_at(buf, pos, struct.calcsize(fmt))
        return struct.unpack(fmt, raw)[0], pos
    if b in (0xD9, 0xDA, 0xDB):
        fmt = {0xD9: '>B', 0xDA: '>H', 0xDB: '>I'}[b]
        hdr, pos = _read_at(buf, pos, struct.calcsize(fmt))
        length = struct.unpack(fmt, hdr)[0]
        raw, pos = _read_at(buf, pos, length)
        return raw.decode('utf-8'), pos
    if b in (0xDC, 0xDD):
        fmt = '>H' if b == 0xDC else '>I'
        hdr, pos = _read_at(buf, pos, struct.calcsize(fmt))
        return _decode_array(buf, pos, struct.unpack(fmt, hdr)[0])
    if b in (0xDE, 0xDF):
        fmt = '>H' if b == 0xDE else '>I'
        hdr, pos = _read_at(buf, pos, struct.calcsize(fmt))
        return _decode_map(buf, pos, struct.unpack(fmt, hdr)[0])
    raise ValueError(f'Unsupported msgpack tag: 0x{b:02x}')


def _decode_array(buf, pos, count):
    items = []
    for _ in range(count):
        val, pos = _decode_one(buf, pos)
        items.append(val)
    return items, pos


def _decode_map(buf, pos, count):
    out = {}
    for _ in range(count):
        key, pos = _decode_one(buf, pos)
        val, pos = _decode_one(buf, pos)
        out[key] = val
    return out, pos


def msgpack_decode(raw):
    val, pos = _decode_one(raw, 0)
    if pos != len(raw):
        raise ValueError(f'Trailing msgpack bytes: {len(raw) - pos}')
    return val


class WireError(RuntimeError):
    """Error returned by the Holochain conductor external wire API."""

    def __init__(self, payload):
        self.payload = payload
        super().__init__(repr(payload))


class _WebSocketClient:
    def __init__(self, port, host='127.0.0.1', origin='http://localhost', timeout=30.0):
        self._sock = socket.create_connection((host, port), timeout=timeout)
        self._buf = bytearray()
        self._next_id = 1
        key = base64.b64encode(os.urandom(16)).decode('ascii')
        handshake = (
            f'GET / HTTP/1.1\r\n'
            f'Host: {host}:{port}\r\n'
            f'Upgrade: websocket\r\n'
            f'Connection: Upgrade\r\n'
            f'Sec-WebSocket-Key: {key}\r\n'
            f'Sec-WebSocket-Version: 13\r\n'
            f'Origin: {origin}\r\n'
            f'\r\n'
        ).encode('ascii')
        self._sock.sendall(handshake)
        while b'\r\n\r\n' not in self._buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise RuntimeError('WebSocket handshake closed unexpectedly')
            self._buf.extend(chunk)
        end = self._buf.index(b'\r\n\r\n') + 4
        header = bytes(self._buf[:end]).decode('ascii', errors='replace')
        del self._buf[:end]
        if '101 ' not in header.splitlines()[0]:
            raise RuntimeError(f'WebSocket handshake failed: {header.splitlines()[0]}')

    def close(self):
        try:
            self._send_frame(0x8, b'')
        except OSError:
            pass
        self._sock.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _read_exact(self, n):
        while len(self._buf) < n:
            chunk = self._sock.recv(65536)
            if not chunk:
                raise RuntimeError('WebSocket connection closed')
            self._buf.extend(chunk)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out

    def _send_frame(self, opcode, payload):
        mask = os.urandom(4)
        header = bytearray([0x80 | opcode])
        n = len(payload)
        if n < 126:
            header.append(0x80 | n)
        elif n <= 0xFFFF:
            header.append(0x80 | 126)
            header.extend(struct.pack('>H', n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack('>Q', n))
        header.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def _recv_message(self):
        fragments = []
        while True:
            b0, b1 = self._read_exact(2)
            fin = (b0 & 0x80) != 0
            opcode = b0 & 0x0F
            masked = (b1 & 0x80) != 0
            length = b1 & 0x7F
            if length == 126:
                length = struct.unpack('>H', self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack('>Q', self._read_exact(8))[0]
            mask_key = self._read_exact(4) if masked else None
            payload = self._read_exact(length)
            if mask_key:
                payload = bytes(b ^ mask_key[i & 3] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise RuntimeError('WebSocket closed by conductor')
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode == 0xA:
                continue
            fragments.append(payload)
            if fin:
                return b''.join(fragments)

    def send_authenticate(self, token):
        wire = {
            'type': 'authenticate',
            'data': msgpack_encode({'token': token}),
        }
        self._send_frame(0x2, msgpack_encode(wire))

    def request(self, payload):
        req_id = self._next_id
        self._next_id += 1
        wire = {
            'type': 'request',
            'id': req_id,
            'data': msgpack_encode(payload),
        }
        self._send_frame(0x2, msgpack_encode(wire))
        while True:
            msg = msgpack_decode(self._recv_message())
            if msg.get('type') == 'signal':
                continue
            if msg.get('type') == 'response' and msg.get('id') == req_id:
                data = msg.get('data')
                return None if data is None else msgpack_decode(data)


def admin_request(admin_port, req):
    with _WebSocketClient(admin_port) as ws:
        resp = ws.request(req)
        if isinstance(resp, dict) and resp.get('type') == 'error':
            raise WireError(resp.get('value'))
        return resp


def attach_app_interface(admin_port, app_id):
    resp = admin_request(admin_port, {
        'type': 'attach_app_interface',
        'value': {
            'port': None,
            'danger_bind_addr': None,
            'allowed_origins': '*',
            'installed_app_id': app_id,
        },
    })
    return resp['value']['port']


def issue_app_auth_token(admin_port, app_id):
    resp = admin_request(admin_port, {
        'type': 'issue_app_authentication_token',
        'value': {
            'installed_app_id': app_id,
            'expiry_seconds': 300,
            'single_use': False,
        },
    })
    return resp['value']['token']


def grant_assigned_capability(admin_port, dna_hash, cell_agent, zome_name, fn_names, signer_pk):
    signer_agent = agent_pubkey_from_ed25519(signer_pk)
    secret = os.urandom(64)
    resp = admin_request(admin_port, {
        'type': 'grant_zome_call_capability',
        'value': {
            'cell_id': [decode_holohash(dna_hash), decode_holohash(cell_agent)],
            'cap_grant': {
                'tag': 'lab-operator',
                'constraint': {
                    'type': 'assigned',
                    'value': {
                        'secret': secret,
                        'assignees': [signer_agent],
                    },
                },
                'grant': {
                    'functions': {
                        'type': 'listed',
                        'value': [[zome_name, fn] for fn in fn_names],
                    },
                },
            },
        },
    })
    return resp['value'], secret


def list_capability_grants(admin_port, app_id, include_revoked=False):
    resp = admin_request(admin_port, {
        'type': 'list_capability_grants',
        'value': {
            'installed_app_id': app_id,
            'include_revoked': include_revoked,
        },
    })
    return resp['value']


class AppClient:
    """App WebSocket client with signed ZomeCall support."""

    def __init__(self, app_port, token):
        self._ws = _WebSocketClient(app_port)
        self._ws.send_authenticate(token)

    def close(self):
        self._ws.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def app_info(self):
        resp = self._ws.request({'type': 'app_info'})
        if isinstance(resp, dict) and resp.get('type') == 'error':
            raise WireError(resp.get('value'))
        return resp['value']

    def call_zome(self, dna_hash, cell_agent, zome_name, fn_name, payload, signer_seed, signer_pk, cap_secret=None):
        params = {
            'provenance': agent_pubkey_from_ed25519(signer_pk),
            'cell_id': [decode_holohash(dna_hash), decode_holohash(cell_agent)],
            'zome_name': zome_name,
            'fn_name': fn_name,
            'cap_secret': cap_secret,
            'payload': msgpack_encode(payload),
            'nonce': os.urandom(32),
            'expires_at': int((time.time() + 120) * 1_000_000),
        }
        params_bytes = msgpack_encode(params)
        sig = ed25519_sign(signer_seed, signer_pk, hashlib.sha512(params_bytes).digest())
        resp = self._ws.request({
            'type': 'call_zome',
            'value': {
                'bytes': params_bytes,
                'signature': sig,
            },
        })
        if isinstance(resp, dict) and resp.get('type') == 'error':
            raise WireError(resp.get('value'))
        return msgpack_decode(resp['value'])
