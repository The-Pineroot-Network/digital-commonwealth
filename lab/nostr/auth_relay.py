"""Minimal NIP-01/NIP-42 authorizing Nostr relay backed by SQLite."""
import argparse, base64, hashlib, json, secrets, socketserver, sqlite3, struct, subprocess, threading, time

WS_GUID, GOV_KINDS = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", {4201, 4202, 4203, 4204}


def verify_sig(nak_bin, ev):
    """Verify NIP-01 event id and Schnorr signature via pinned nak binary."""
    return subprocess.run([nak_bin, "verify"], input=json.dumps(ev), capture_output=True, text=True, timeout=10).returncode == 0


def recv_exact(sock, count):
    """Read count bytes from sock or return None on EOF."""
    buf = bytearray()
    while len(buf) < count and (chunk := sock.recv(count - len(buf))):
        buf.extend(chunk)
    return bytes(buf) if len(buf) == count else None


def ws_send(sock, data, opcode=0x1):
    """Send one unmasked WebSocket frame."""
    raw = data.encode("utf-8") if isinstance(data, str) else data
    n = len(raw)
    hdr = bytes([0x80 | opcode, n]) if n < 126 else struct.pack("!BBH" if n < 65536 else "!BBQ", 0x80 | opcode, 126 if n < 65536 else 127, n)
    sock.sendall(hdr + raw)


def ws_recv(sock):
    """Receive one WebSocket text frame, handling ping/close control frames."""
    while (hdr := recv_exact(sock, 2)):
        opcode, b2 = hdr[0] & 0x0F, hdr[1]
        length = b2 & 0x7F
        if length in (126, 127):
            ext = recv_exact(sock, 2 if length == 126 else 8)
            if not ext:
                return None
            length = struct.unpack("!H" if length == 126 else "!Q", ext)[0]
        mask = recv_exact(sock, 4) if (b2 & 0x80) else b""
        raw = recv_exact(sock, length)
        if mask is None or raw is None:
            return None
        payload = bytearray(raw)
        for i in range(length if mask else 0):
            payload[i] ^= mask[i % 4]
        if opcode == 0x8:
            return None
        if opcode == 0x9:
            ws_send(sock, bytes(payload), opcode=0xA)
        elif opcode == 0x1:
            return payload.decode("utf-8")


def tag_vals(tags, key):
    """Return values for tags matching key."""
    return [t[1] for t in tags if isinstance(t, list) and len(t) >= 2 and t[0] == key]


def compute_policy(conn, root_pubkey):
    """Derive stewards, granted member scopes and revoked pubkeys from SQLite."""
    stewards, members, revoked = {root_pubkey}, {}, set()
    for author, kind, raw_tags in conn.execute(
        "SELECT pubkey, kind, tags FROM events WHERE kind IN (4201,4202,4203,4204) ORDER BY created_at ASC, seq ASC"
    ):
        if author not in stewards:
            continue
        tags = json.loads(raw_tags)
        targets, scopes = tag_vals(tags, "p"), [s for s in tag_vals(tags, "t") if s.startswith("resource:")]
        if kind == 4201:
            stewards.update(targets)
        for pub in targets if kind != 4201 else ():
            if kind == 4202:
                revoked.discard(pub)
                members.setdefault(pub, set()).update(scopes)
            elif kind == 4203:
                members.get(pub, set()).difference_update(scopes)
            elif kind == 4204:
                revoked.add(pub)
                members.pop(pub, None)
    return stewards, members, revoked


def matches_filter(ev, flt):
    """Return True if event satisfies one NIP-01 filter."""
    checks = (("ids", ev["id"] in flt.get("ids", ())), ("authors", ev["pubkey"] in flt.get("authors", ())),
              ("kinds", ev["kind"] in flt.get("kinds", ())), ("since", ev["created_at"] >= flt.get("since", 0)),
              ("until", ev["created_at"] <= flt.get("until", 0)))
    return all(ok for k, ok in checks if k in flt) and all(
        any(v in vals for v in tag_vals(ev["tags"], k[1:])) for k, vals in flt.items() if k.startswith("#") and len(k) > 1
    )


class AuthRelayHandler(socketserver.BaseRequestHandler):
    """WebSocket session handler enforcing NIP-42 auth and charter admission."""

    def handle(self):
        raw = b""
        while b"\r\n\r\n" not in raw and (chunk := self.request.recv(4096)):
            raw += chunk
        hdrs = {k.lower(): v.strip() for l in raw.decode("utf-8", "replace").split("\r\n")[1:] if ":" in l for k, v in [l.split(":", 1)]}
        if not (key := hdrs.get("sec-websocket-key")):
            return
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        self.request.sendall(f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n".encode())
        challenge, authed = secrets.token_hex(16), None
        ws_send(self.request, json.dumps(["AUTH", challenge]))

        while (text := ws_recv(self.request)) is not None:
            msg = json.loads(text)
            verb = msg[0]
            if verb == "AUTH":
                ev = msg[1]
                relays = [r.rstrip("/") for r in tag_vals(ev.get("tags", []), "relay")]
                ok = (ev.get("kind") == 22242 and challenge in tag_vals(ev.get("tags", []), "challenge")
                      and self.server.relay_url.rstrip("/") in relays and abs(time.time() - ev.get("created_at", 0)) <= 600
                      and verify_sig(self.server.nak_bin, ev))
                authed = ev["pubkey"] if ok else authed
                ws_send(self.request, json.dumps(["OK", ev["id"], ok, "" if ok else "invalid: NIP-42 auth failed"]))
            elif verb == "EVENT":
                ok, reason = self.admit_event(msg[1], authed)
                ws_send(self.request, json.dumps(["OK", msg[1]["id"], ok, reason]))
            elif verb == "REQ":
                sub_id, filters = msg[1], msg[2:]
                if not authed:
                    ws_send(self.request, json.dumps(["CLOSED", sub_id, "auth-required: authenticate via NIP-42"]))
                    continue
                with self.server.lock:
                    stewards, members, revoked = compute_policy(self.server.conn, self.server.root_pubkey)
                    allowed = authed in stewards or (authed in members and authed not in revoked)
                    rows = self.server.conn.execute("SELECT id,pubkey,created_at,kind,tags,content,sig FROM events ORDER BY created_at DESC, seq DESC").fetchall() if allowed else []
                if not allowed:
                    ws_send(self.request, json.dumps(["CLOSED", sub_id, "restricted: active membership required"]))
                    continue
                for flt in filters:
                    sent, limit = 0, flt.get("limit") or len(rows)
                    for r in rows:
                        ev = {"id": r[0], "pubkey": r[1], "created_at": r[2], "kind": r[3], "tags": json.loads(r[4]), "content": r[5], "sig": r[6]}
                        if matches_filter(ev, flt):
                            ws_send(self.request, json.dumps(["EVENT", sub_id, ev]))
                            sent += 1
                            if sent >= limit:
                                break
                ws_send(self.request, json.dumps(["EOSE", sub_id]))
            elif verb == "CLOSE":
                ws_send(self.request, json.dumps(["CLOSED", msg[1], ""]))

    def admit_event(self, ev, authed):
        if not authed:
            return False, "auth-required: authenticate via NIP-42"
        if not verify_sig(self.server.nak_bin, ev):
            return False, "invalid: signature verification failed"
        with self.server.lock:
            stewards, members, revoked = compute_policy(self.server.conn, self.server.root_pubkey)
            if ev["kind"] in GOV_KINDS:
                if authed not in stewards or ev["pubkey"] not in stewards:
                    return False, "restricted: steward authority required"
            else:
                if authed != ev["pubkey"] or ev["pubkey"] not in members or ev["pubkey"] in revoked:
                    return False, "restricted: membership missing or revoked"
                scopes = [s for s in tag_vals(ev["tags"], "t") if s.startswith("resource:")]
                if not scopes or not set(scopes).issubset(members[ev["pubkey"]]):
                    return False, "restricted: scope not granted or revoked"
            self.server.conn.execute("INSERT OR IGNORE INTO events (id,pubkey,created_at,kind,tags,content,sig) VALUES (?,?,?,?,?,?,?)",
                                     (ev["id"], ev["pubkey"], ev["created_at"], ev["kind"], json.dumps(ev["tags"]), ev["content"], ev["sig"]))
            self.server.conn.commit()
        return True, ""


def main():
    p = argparse.ArgumentParser()
    for flag, kw in (("--host", {"default": "127.0.0.1"}), ("--port", {"type": int, "required": True}),
                     ("--db", {"required": True}), ("--root", {"required": True}), ("--nak", {"default": "./nak"})):
        p.add_argument(flag, **kw)
    a = p.parse_args()
    conn = sqlite3.connect(a.db, check_same_thread=False)
    conn.execute("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, pubkey TEXT NOT NULL, created_at INTEGER NOT NULL, kind INTEGER NOT NULL, tags TEXT NOT NULL, content TEXT NOT NULL, sig TEXT NOT NULL)")
    conn.commit()
    srv_cls = type("RelayServer", (socketserver.ThreadingTCPServer,), {"allow_reuse_address": True, "daemon_threads": True})
    with srv_cls((a.host, a.port), AuthRelayHandler) as srv:
        srv.conn, srv.lock, srv.root_pubkey, srv.nak_bin, srv.relay_url = conn, threading.Lock(), a.root, a.nak, f"ws://{a.host}:{a.port}"
        srv.serve_forever()


if __name__ == "__main__":
    main()
