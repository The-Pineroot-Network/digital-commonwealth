#!/usr/bin/env python3
"""Run isolated Vere 3+1 ship Commonwealth Hello, Clay, Gall and pier continuity checks."""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r")


def clean_text(raw: str) -> str:
    """Strip terminal escape sequences and carriage returns."""
    return ANSI_RE.sub("", raw)


def sha256_file(path: Path) -> str:
    """Return hex SHA-256 digest of a file."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def count_hoon_lines(path: Path) -> dict[str, int]:
    """Count total, non-empty and non-comment Hoon lines."""
    lines = path.read_text(encoding="utf-8").splitlines()
    nonempty = [ln for ln in lines if ln.strip()]
    code = [ln for ln in nonempty if not ln.lstrip().startswith("::")]
    return {
        "total_lines": len(lines),
        "nonempty_lines": len(nonempty),
        "code_lines": len(code),
    }


def dir_footprint_mib(path: Path) -> dict[str, float]:
    """Measure apparent bytes and allocated disk blocks in MiB for a pier directory."""
    apparent_bytes = 0
    disk_bytes = 0
    for root, _, files in os.walk(path):
        for fname in files:
            fpath = Path(root) / fname
            try:
                st = fpath.lstat()
            except OSError:
                continue
            apparent_bytes += st.st_size
            disk_bytes += st.st_blocks * 512
    mib = 1024 * 1024
    return {
        "apparent_mib": round(apparent_bytes / mib, 2),
        "disk_mib": round(disk_bytes / mib, 2),
    }


def lens_dojo(port: int, expr: str, timeout: float = 15.0) -> str:
    """Evaluate a pure Dojo expression or scry via Vere's loopback HTTP Lens endpoint."""
    payload = json.dumps({"source": {"dojo": expr}, "sink": {"stdout": None}}).encode("utf-8")
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            raise RuntimeError(f"Lens HTTP status {resp.status} on port {port}")
        return json.loads(resp.read().decode("utf-8")).strip()


def parse_hoon_cord(raw: str) -> str:
    """Unquote a Dojo-printed @t cord."""
    text = raw.strip()
    if text.startswith("'") and text.endswith("'"):
        text = text[1:-1].replace("\\'", "'").replace("\\\\", "\\")
    return text


class VereShip:
    """Manage a single Vere ship process attached to a dedicated PTY."""

    def __init__(self, name: str, binary: Path, args: list[str], log_path: Path) -> None:
        self.name = name
        self.binary = binary
        self.args = args
        self.log_path = log_path
        self.raw_buf = ""
        self.clean_buf = ""
        self.lens_port: int | None = None
        self.ames_port: int | None = None
        self.peak_rss_mib: float = 0.0
        master_fd, slave_fd = pty.openpty()
        fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 140, 0, 0))
        self.master_fd: int | None = master_fd
        try:
            self.proc = subprocess.Popen(
                [str(binary), *args],
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                preexec_fn=os.setsid,
                close_fds=True,
            )
        finally:
            os.close(slave_fd)

    def read_available(self) -> None:
        """Drain any pending PTY bytes without blocking."""
        if self.master_fd is None:
            return
        while True:
            readable, _, _ = select.select([self.master_fd], [], [], 0)
            if not readable:
                break
            try:
                chunk = os.read(self.master_fd, 8192)
            except OSError:
                self._close_fd()
                break
            if not chunk:
                self._close_fd()
                break
            text = chunk.decode("utf-8", errors="replace")
            self.raw_buf += text
            self.clean_buf = clean_text(self.raw_buf)

    def _close_fd(self) -> None:
        if self.master_fd is not None:
            try:
                os.close(self.master_fd)
            except OSError:
                pass
            self.master_fd = None

    def send_line(self, command: str) -> None:
        """Send a line to Dojo via the PTY."""
        if self.master_fd is None:
            raise RuntimeError(f"{self.name}: PTY closed before sending {command!r}")
        os.write(self.master_fd, command.encode("utf-8") + b"\r")

    def write_log(self) -> None:
        """Persist cleaned console output for evidence review."""
        self.log_path.write_text(self.clean_buf, encoding="utf-8")

    def extract_int(self, pattern: str) -> int:
        """Return the last integer captured by pattern in clean output."""
        matches = re.findall(pattern, self.clean_buf)
        if not matches:
            raise RuntimeError(f"{self.name}: missing pattern {pattern!r}")
        return int(matches[-1])

    def sample_rss_mib(self) -> float:
        """Sample total VmHWM (peak RSS) across this ship's king and serf processes."""
        if self.proc.poll() is not None:
            return self.peak_rss_mib
        pgid = self.proc.pid
        total_kib = 0
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            try:
                pid = int(entry)
                if os.getpgid(pid) != pgid:
                    continue
                status_text = Path(f"/proc/{pid}/status").read_text(encoding="utf-8")
            except OSError:
                continue
            hwm = re.search(r"^VmHWM:\s+(\d+)\s+kB", status_text, re.MULTILINE)
            rss = re.search(r"^VmRSS:\s+(\d+)\s+kB", status_text, re.MULTILINE)
            if hwm:
                total_kib += int(hwm.group(1))
            elif rss:
                total_kib += int(rss.group(1))
        mib = round(total_kib / 1024.0, 2)
        if mib > self.peak_rss_mib:
            self.peak_rss_mib = mib
        return self.peak_rss_mib

    def scry_json(self) -> dict:
        """Scry %hello's JSON state via loopback HTTP Lens."""
        if self.lens_port is None:
            raise RuntimeError(f"{self.name}: lens_port unset")
        raw = lens_dojo(self.lens_port, ".^(@t %gx /=hello=/json/noun)")
        return json.loads(parse_hoon_cord(raw))

    def scry_cz(self, desk: str = "commonwealth") -> str:
        """Scry Clay's %cz Merkle root hash for a desk."""
        if self.lens_port is None:
            raise RuntimeError(f"{self.name}: lens_port unset")
        return lens_dojo(self.lens_port, f".^(@uv %cz /={desk}=)")

    def shutdown(self, timeout: float = 15.0) -> int:
        """Sample final peak RSS, request clean |exit via Dojo and wait for termination."""
        self.sample_rss_mib()
        if self.proc.poll() is None and self.master_fd is not None:
            try:
                self.send_line("|exit")
            except OSError:
                pass
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            self.read_available()
            rc = self.proc.poll()
            if rc is not None:
                self._close_fd()
                self.write_log()
                return rc
            time.sleep(0.2)
        for sig in (signal.SIGTERM, signal.SIGKILL):
            if self.proc.poll() is None:
                try:
                    os.killpg(self.proc.pid, sig)
                except ProcessLookupError:
                    pass
                time.sleep(1.0)
        rc = self.proc.wait(timeout=5)
        self._close_fd()
        self.write_log()
        return rc


def poll_until(
    ships: list[VereShip],
    predicate,
    timeout: float,
    description: str,
) -> float:
    """Drain PTYs of active ships until predicate returns True."""
    start = time.monotonic()
    deadline = start + timeout
    while time.monotonic() < deadline:
        fds = [s.master_fd for s in ships if s.master_fd is not None]
        if fds:
            select.select(fds, [], [], 0.25)
        else:
            time.sleep(0.25)
        for ship in ships:
            ship.read_available()
            if ship.proc.poll() is not None and ship.proc.returncode != 0:
                raise RuntimeError(
                    f"{ship.name} exited unexpectedly with {ship.proc.returncode} while waiting for {description}\n"
                    f"--- {ship.name} tail ---\n{ship.clean_buf[-2000:]}"
                )
        if predicate():
            for ship in ships:
                ship.sample_rss_mib()
            return round(time.monotonic() - start, 2)
    tails = "\n".join(f"--- {s.name} tail ---\n{s.clean_buf[-1500:]}" for s in ships)
    raise RuntimeError(f"Timed out after {timeout}s waiting for: {description}\n{tails}")


def wait_scry(
    ships: list[VereShip],
    target: VereShip,
    predicate,
    timeout: float,
    description: str,
) -> tuple[dict, float]:
    """Poll a ship's %hello JSON scry until predicate(data) is True."""
    start = time.monotonic()
    deadline = start + timeout
    last_err: Exception | None = None
    last_data: dict | None = None
    while time.monotonic() < deadline:
        for ship in ships:
            ship.read_available()
            if ship.proc.poll() is not None and ship.proc.returncode != 0:
                raise RuntimeError(
                    f"{ship.name} exited unexpectedly with {ship.proc.returncode} while waiting for {description}"
                )
        try:
            data = target.scry_json()
            last_data = data
            if predicate(data):
                target.sample_rss_mib()
                return data, round(time.monotonic() - start, 2)
        except (urllib.error.URLError, json.JSONDecodeError, RuntimeError, TimeoutError) as err:
            last_err = err
        time.sleep(0.3)
    raise RuntimeError(
        f"Timed out after {timeout}s waiting for scry on {target.name}: {description}\n"
        f"last_data={last_data!r} last_err={last_err!r}\n"
        f"--- {target.name} tail ---\n{target.clean_buf[-1500:]}"
    )


def send_and_wait_buf(
    ships: list[VereShip],
    target: VereShip,
    command: str,
    substr: str,
    timeout: float,
    description: str,
) -> float:
    """Send a Dojo command and wait for substr to appear after the previous buffer length."""
    start_idx = len(target.clean_buf)
    target.send_line(command)
    return poll_until(ships, lambda: substr in target.clean_buf[start_idx:], timeout, description)


def run_nonfake_comet_check(binary: Path, pill: Path, work_dir: Path, log_path: Path) -> dict:
    """Verify that non-fake comet boot fails offline without upstream Urbit infrastructure."""
    pier = work_dir / "nonfake-comet"
    started = time.monotonic()
    proc = subprocess.run(
        [str(binary), "-t", "--no-dock", "-B", str(pill), "-c", str(pier)],
        capture_output=True,
        text=True,
        timeout=25,
        check=False,
    )
    elapsed = round(time.monotonic() - started, 2)
    combined = clean_text(proc.stdout + proc.stderr)
    log_path.write_text(combined, encoding="utf-8")
    expected = "failed to fetch https://bootstrap.urbit.org/comet-stars.jam"
    if proc.returncode == 0 or expected not in combined:
        raise RuntimeError(
            f"Expected offline non-fake comet boot to fail on {expected!r}; "
            f"exit={proc.returncode}\n{combined}"
        )
    return {
        "exit_code": proc.returncode,
        "duration_s": elapsed,
        "blocked_on": "https://bootstrap.urbit.org/comet-stars.jam",
    }


def scan_pier_for_token(pier: Path, token: str) -> int:
    """Count occurrences of a UTF-8 token across all files in a pier directory."""
    needle = token.encode("utf-8")
    hits = 0
    for root, _, files in os.walk(pier):
        for fname in files:
            fpath = Path(root) / fname
            try:
                data = fpath.read_bytes()
            except OSError:
                continue
            hits += data.count(needle)
    return hits


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: ship_experiment.py SCRATCH_DIR OUTPUT_DIR", file=sys.stderr)
        return 2

    scratch = Path(sys.argv[1]).resolve()
    output = Path(sys.argv[2]).resolve()
    lab_dir = Path(__file__).resolve().parent
    desk_src = lab_dir / "desk"
    binary = scratch / "vere-v4.6-linux-x86_64"
    pill = scratch / "urbit-v4.6.pill"

    run_token = f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{uuid.uuid4().hex[:8]}"
    secret_token = f"sec-{uuid.uuid4().hex[:12]}"
    secret_payload = f"Confidential {secret_token} for ~bud"

    hello_hoon_src = desk_src / "app" / "hello.hoon"
    desk_bill_src = desk_src / "desk.bill"
    sys_kelvin_src = desk_src / "sys.kelvin"
    hoon_loc = count_hoon_lines(hello_hoon_src)
    expected_hello_sha256 = sha256_file(hello_hoon_src)
    expected_bill_sha256 = sha256_file(desk_bill_src)

    op_a_pier = scratch / "operator-a" / "zod"
    op_b_pier = scratch / "operator-b" / "nec"
    op_c_pier = scratch / "operator-c" / "bud"
    op_c_migrated_dir = scratch / "operator-c-migrated"
    op_c_migrated_pier = op_c_migrated_dir / "bud"
    op_d_pier = scratch / "operator-d" / "wes"
    for p in (op_a_pier.parent, op_b_pier.parent, op_c_pier.parent, op_c_migrated_dir, op_d_pier.parent):
        p.mkdir(parents=True, exist_ok=True)

    nonfake = run_nonfake_comet_check(binary, pill, scratch, output / "nonfake-comet.log")
    print(f"Verified offline non-fake comet block (exit {nonfake['exit_code']} in {nonfake['duration_s']}s)")

    active_ships: list[VereShip] = []
    try:
        # 1. Boot three fake ships concurrently: ~zod (founder), ~nec (survivor B), ~bud (survivor C / Alice).
        zod = VereShip(
            "zod",
            binary,
            ["-F", "zod", "-B", str(pill), "--no-dock", "--http-port", "8080", "-c", str(op_a_pier)],
            output / "zod.log",
        )
        nec = VereShip(
            "nec",
            binary,
            ["-F", "nec", "-B", str(pill), "--no-dock", "--http-port", "8081", "-c", str(op_b_pier)],
            output / "nec.log",
        )
        bud = VereShip(
            "bud-pre",
            binary,
            ["-F", "bud", "-B", str(pill), "--no-dock", "--http-port", "8082", "-c", str(op_c_pier)],
            output / "bud-pre.log",
        )
        active_ships.extend([zod, nec, bud])

        boot_3_s = poll_until(
            active_ships,
            lambda: all(
                "mesa: live on " in s.clean_buf
                and "pier (" in s.clean_buf
                and "): live" in s.clean_buf
                and "http: loopback live on http://localhost:" in s.clean_buf
                for s in active_ships
            ),
            timeout=240.0,
            description="concurrent initial offline boot of ~zod, ~nec and ~bud",
        )
        for sh, expected_id in ((zod, "~zod"), (nec, "~nec"), (bud, "~bud")):
            sh.ames_port = sh.extract_int(r"mesa: live on (\d+) \(localhost only\)")
            sh.lens_port = sh.extract_int(r"http: loopback live on http://localhost:(\d+)")
            actual_id = lens_dojo(sh.lens_port, "our")
            if actual_id != expected_id:
                raise RuntimeError(f"Unexpected Lens ship ID for {sh.name}: {actual_id!r}")
        print(f"Booted ~zod, ~nec, ~bud concurrently offline in {boot_3_s}s")

        # 2. Deploy %commonwealth desk and %hello Gall agent on founder ~zod.
        send_and_wait_buf(active_ships, zod, "|merge %commonwealth our %base", "merged", 25.0, "~zod merge %commonwealth")
        zod.send_line("|mount %commonwealth")
        zod_desk = op_a_pier / "commonwealth"
        poll_until(active_ships, lambda: (zod_desk / "sys.kelvin").is_file(), 20.0, "~zod mount %commonwealth")
        if (zod_desk / "sys.kelvin").read_text(encoding="utf-8").strip() != sys_kelvin_src.read_text(encoding="utf-8").strip():
            raise RuntimeError("Mounted %base sys.kelvin does not match lab/urbit/desk/sys.kelvin")
        shutil.copy2(desk_bill_src, zod_desk / "desk.bill")
        shutil.copy2(hello_hoon_src, zod_desk / "app" / "hello.hoon")

        send_and_wait_buf(active_ships, zod, "|commit %commonwealth", "/app/hello/hoon", 20.0, "~zod commit %commonwealth")
        zod_install_s = send_and_wait_buf(
            active_ships, zod, "|install our %commonwealth", "gall: booted %hello", 45.0, "~zod install %commonwealth"
        )
        send_and_wait_buf(active_ships, zod, "|public %commonwealth", ">=", 15.0, "~zod |public %commonwealth")
        zod_cz = zod.scry_cz("commonwealth")

        zod.send_line(":hello [%init-founder ~]")
        wait_scry(
            active_ships,
            zod,
            lambda d: d["founder"] == "~zod" and "~zod" in d["stewards"] and d["seq"] >= 1,
            20.0,
            "~zod init-founder",
        )
        print(f"Deployed %commonwealth (%hello) on ~zod in {zod_install_s}s (cz={zod_cz})")

        # 3. Install %commonwealth over loopback Ames on ~nec and ~bud; publish on ~nec.
        nec_start_idx = len(nec.clean_buf)
        bud_start_idx = len(bud.clean_buf)
        nec.send_line("|install ~zod %commonwealth")
        bud.send_line("|install ~zod %commonwealth")
        install_3_s = poll_until(
            active_ships,
            lambda: (
                "gall: booted %hello" in nec.clean_buf[nec_start_idx:]
                and "gall: booted %hello" in bud.clean_buf[bud_start_idx:]
            ),
            60.0,
            "~nec and ~bud Clay install from ~zod",
        )
        send_and_wait_buf(active_ships, nec, "|public %commonwealth", ">=", 15.0, "~nec |public %commonwealth")
        nec_cz = nec.scry_cz("commonwealth")
        bud_cz = bud.scry_cz("commonwealth")
        if nec_cz != zod_cz or bud_cz != zod_cz:
            raise RuntimeError(f"Clay %cz hash mismatch: zod={zod_cz} nec={nec_cz} bud={bud_cz}")

        nec.send_line(":hello [%follow ~zod]")
        bud.send_line(":hello [%follow ~zod]")
        wait_scry(
            active_ships,
            zod,
            lambda d: "~nec" in d["pubkeys"] and "~bud" in d["pubkeys"],
            25.0,
            "~nec and ~bud key registration on ~zod",
        )
        wait_scry(active_ships, nec, lambda d: "~bud" in d["pubkeys"], 20.0, "~nec sync pubkeys")
        wait_scry(active_ships, bud, lambda d: "~nec" in d["pubkeys"], 20.0, "~bud sync pubkeys")
        print(f"~nec and ~bud installed %commonwealth and synced keys in {install_3_s}s")

        # 4. Pre-founder governance: add ~nec as steward, admit ~bud, grant %alpha and %control.
        zod.send_line(":hello [%add-steward ~nec]")
        wait_scry(active_ships, zod, lambda d: "~nec" in d["stewards"], 15.0, "add ~nec steward")
        zod.send_line(":hello [%admit ~bud]")
        wait_scry(active_ships, zod, lambda d: "~bud" in d["members"] and d["members"]["~bud"]["active"], 15.0, "admit ~bud")
        zod.send_line(":hello [%grant ~bud %alpha]")
        wait_scry(
            active_ships,
            zod,
            lambda d: "alpha" in d["members"]["~bud"]["scopes"],
            15.0,
            "grant %alpha to ~bud",
        )
        zod.send_line(":hello [%grant ~bud %control]")
        wait_scry(
            active_ships,
            nec,
            lambda d: "~nec" in d["stewards"]
            and "~bud" in d["members"]
            and set(d["members"]["~bud"]["scopes"]) == {"alpha", "control"},
            20.0,
            "~nec sync governance state",
        )
        wait_scry(
            active_ships,
            bud,
            lambda d: set(d["members"].get("~bud", {}).get("scopes", [])) == {"alpha", "control"},
            20.0,
            "~bud sync governance state",
        )

        # 5. Pre-founder scoped publication (Test 07 / Test 09): %alpha accepted, %beta rejected.
        pre_alpha_msg = f"Commonwealth Hello {run_token} pre-founder-alpha"
        bud.send_line(f":hello [%publish %alpha '{pre_alpha_msg}']")
        wait_scry(
            active_ships,
            bud,
            lambda d: d["last_pub"] == {"scope": "alpha", "ok": True},
            20.0,
            "~bud %alpha publish ack",
        )
        wait_scry(
            active_ships,
            nec,
            lambda d: any(p["scope"] == "alpha" and p["text"] == pre_alpha_msg and p["author"] == "~bud" for p in d["posts"]),
            20.0,
            "~nec sync ~bud %alpha post",
        )

        ungranted_beta_msg = f"Commonwealth Hello {run_token} ungranted-beta"
        bud.send_line(f":hello [%publish %beta '{ungranted_beta_msg}']")
        wait_scry(
            active_ships,
            bud,
            lambda d: d["last_pub"] == {"scope": "beta", "ok": False},
            20.0,
            "~bud %beta rejection ack",
        )
        if any(p["scope"] == "beta" for p in nec.scry_json()["posts"]):
            raise RuntimeError("Ungranted %beta post unexpectedly reached ledger")
        print("Verified pre-founder %alpha acceptance and %beta scope denial")

        # 6. Test 06 (part 1): Send sealed correspondence (~zod -> ~bud via intermediary ~nec).
        zod.send_line(f":hello [%send-sealed ~bud ~nec '{secret_payload}']")
        nec_sealed_state, _ = wait_scry(
            active_ships,
            nec,
            lambda d: len(d["sealed"]) == 1,
            20.0,
            "~nec stores sealed envelope",
        )
        env = nec_sealed_state["sealed"][0]
        env_seq = env["seq"]
        if env["sender"] != "~zod" or env["recipient"] != "~bud":
            raise RuntimeError(f"Unexpected sealed envelope header: {env}")

        # Verify intermediary ~nec cannot decrypt and holds zero plaintext in memory or disk store.
        nec.send_line(f":hello [%decrypt-sealed {env_seq}]")
        nec_dec_state, _ = wait_scry(
            active_ships,
            nec,
            lambda d: d["last_status"] in ("decrypt-failed", "decrypt-ok"),
            15.0,
            "~nec negative decrypt attempt",
        )
        if nec_dec_state["last_status"] != "decrypt-failed" or nec_dec_state["last_decrypted"] is not None:
            raise RuntimeError(f"Intermediary ~nec unexpectedly decrypted sealed payload: {nec_dec_state}")
        if secret_token in json.dumps(nec_dec_state):
            raise RuntimeError("Secret token leaked into ~nec JSON state")
        print("Stored sealed envelope on intermediary ~nec and confirmed ~nec decrypt fails")

        # 7. Permanently destroy founder ~zod (Test 04 / Test 11 prerequisite).
        zod.sample_rss_mib()
        zod_peak_rss = zod.peak_rss_mib
        zod_rc = zod.shutdown()
        active_ships.remove(zod)
        if zod_rc != 0:
            raise RuntimeError(f"~zod clean shutdown exited with {zod_rc}")
        zod_disk = dir_footprint_mib(op_a_pier)

        shutil.rmtree(op_a_pier)
        if op_a_pier.exists():
            raise RuntimeError("Failed to delete founder ~zod pier directory")

        # Negative control: ~nec cannot reach dead ~zod via |hi.
        hi_zod_before = nec.clean_buf.count("hi ~zod successful")
        nec.send_line(f"|hi ~zod 'Commonwealth Hello {run_token} dead-zod'")
        time.sleep(3.0)
        nec.read_available()
        if nec.clean_buf.count("hi ~zod successful") != hi_zod_before:
            raise RuntimeError("Unexpected |hi acknowledgement from destroyed ~zod")
        print("Shut down and deleted founder ~zod pier; confirmed ~zod unreachable")

        # 8. Test 05: Offline pier migration on surviving ~bud without ~zod.
        bud.sample_rss_mib()
        bud_pre_peak_rss = bud.peak_rss_mib
        bud_pre_event = bud.extract_int(r"pier \((\d+)\): live")
        bud_pre_pubkey = bud.scry_json()["pubkeys"]["~bud"]
        bud_rc = bud.shutdown()
        active_ships.remove(bud)
        if bud_rc != 0:
            raise RuntimeError(f"~bud pre-move shutdown exited with {bud_rc}")

        # Stopped-peer negative control and queued message check.
        hi_bud_before = nec.clean_buf.count("hi ~bud successful")
        queued_msg = f"Commonwealth Hello {run_token} while-bud-stopped"
        nec.send_line(f"|hi ~bud '{queued_msg}'")
        time.sleep(3.0)
        nec.read_available()
        if nec.clean_buf.count("hi ~bud successful") != hi_bud_before:
            raise RuntimeError("Unexpected |hi acknowledgement while ~bud was stopped")

        # Inspect ~nec's on-disk pier (.urb) for secret_token absence (now flushed/persisted too).
        nec_disk_token_hits = scan_pier_for_token(op_b_pier / ".urb", secret_token)
        if nec_disk_token_hits != 0:
            raise RuntimeError(f"Found {nec_disk_token_hits} plaintext secret_token hits in ~nec .urb store")

        shutil.move(str(op_c_pier), str(op_c_migrated_pier))
        if op_c_pier.exists() or not op_c_migrated_pier.is_dir():
            raise RuntimeError("Pier migration failed for ~bud")

        bud_post = VereShip(
            "bud-post",
            binary,
            ["--no-dock", "--http-port", "8083", str(op_c_migrated_pier)],
            output / "bud-post.log",
        )
        active_ships.append(bud_post)
        bud_restart_s = poll_until(
            active_ships,
            lambda: (
                "mesa: live on " in bud_post.clean_buf
                and "pier (" in bud_post.clean_buf
                and "): live" in bud_post.clean_buf
                and "http: loopback live on http://localhost:" in bud_post.clean_buf
            ),
            timeout=45.0,
            description="offline restart of migrated ~bud pier",
        )
        bud_post.ames_port = bud_post.extract_int(r"mesa: live on (\d+) \(localhost only\)")
        bud_post.lens_port = bud_post.extract_int(r"http: loopback live on http://localhost:(\d+)")
        bud_post_event = bud_post.extract_int(r"pier \((\d+)\): live")
        if bud_post_event < bud_pre_event:
            raise RuntimeError(f"Event regression on migrated ~bud: {bud_post_event} < {bud_pre_event}")
        if lens_dojo(bud_post.lens_port, "our") != "~bud":
            raise RuntimeError("Migrated ~bud reported unexpected identity")
        bud_post_state = bud_post.scry_json()
        if bud_post_state["pubkeys"]["~bud"] != bud_pre_pubkey:
            raise RuntimeError("Migrated ~bud crub pubkey changed across pier move")

        # Switch ~bud to surviving steward ~nec, sync sealed envelope from ~nec and decrypt as recipient ~bud.
        bud_post.send_line(":hello [%follow ~nec]")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: len(d["sealed"]) == 1 and d["leader"] == "~nec",
            20.0,
            "~bud syncs sealed envelope from intermediary ~nec after ~zod deletion",
        )
        bud_post.send_line(f":hello [%decrypt-sealed {env_seq}]")
        bud_dec_state, _ = wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_status"] in ("decrypt-failed", "decrypt-ok"),
            15.0,
            "~bud recipient decrypt after ~zod deletion",
        )
        if bud_dec_state["last_status"] != "decrypt-ok" or bud_dec_state["last_decrypted"] != secret_payload:
            raise RuntimeError(f"Recipient ~bud failed decrypt: {bud_dec_state}")

        post_b2n = f"Commonwealth Hello {run_token} post-move-bud-to-nec"
        post_n2b = f"Commonwealth Hello {run_token} post-move-nec-to-bud"
        bud_post.send_line(f"|hi ~nec '{post_b2n}'")
        nec.send_line(f"|hi ~bud '{post_n2b}'")
        poll_until(
            active_ships,
            lambda: (
                "hi ~nec successful" in bud_post.clean_buf
                and f"< ~bud: {post_b2n}" in nec.clean_buf
                and "hi ~bud successful" in nec.clean_buf
                and f"< ~nec: {post_n2b}" in bud_post.clean_buf
                and f"< ~nec: {queued_msg}" in bud_post.clean_buf
            ),
            45.0,
            "post-move bidirectional ~bud <-> ~nec Ames |hi and queued delivery",
        )
        print(f"Migrated ~bud pier offline in {bud_restart_s}s (event {bud_post_event}, queued=True) and decrypted Test 06 sealed envelope")

        # 9. Tests 03, 04, 10, 11: Boot brand-new clean client ~wes AFTER ~zod deletion.
        wes = VereShip(
            "wes",
            binary,
            ["-F", "wes", "-B", str(pill), "--no-dock", "--http-port", "8084", "-c", str(op_d_pier)],
            output / "wes.log",
        )
        active_ships.append(wes)
        wes_boot_s = poll_until(
            active_ships,
            lambda: (
                "mesa: live on " in wes.clean_buf
                and "pier (" in wes.clean_buf
                and "): live" in wes.clean_buf
                and "http: loopback live on http://localhost:" in wes.clean_buf
            ),
            timeout=180.0,
            description="clean post-founder boot of ~wes",
        )
        wes.ames_port = wes.extract_int(r"mesa: live on (\d+) \(localhost only\)")
        wes.lens_port = wes.extract_int(r"http: loopback live on http://localhost:(\d+)")
        if lens_dojo(wes.lens_port, "our") != "~wes":
            raise RuntimeError("Clean ~wes reported unexpected identity")

        # Install %commonwealth directly from surviving ~nec WITHOUT ~zod.
        wes_install_from_nec_s = send_and_wait_buf(
            active_ships,
            wes,
            "|install ~nec %commonwealth",
            "gall: booted %hello",
            60.0,
            "~wes Clay install from ~nec without ~zod",
        )
        wes_cz = wes.scry_cz("commonwealth")
        if wes_cz != zod_cz:
            raise RuntimeError(f"~wes installed %cz {wes_cz} != founder %cz {zod_cz}")

        wes.send_line("|mount %commonwealth")
        wes_desk = op_d_pier / "commonwealth"
        poll_until(active_ships, lambda: (wes_desk / "app" / "hello.hoon").is_file(), 20.0, "~wes mount %commonwealth")
        wes_hello_sha256 = sha256_file(wes_desk / "app" / "hello.hoon")
        wes_bill_sha256 = sha256_file(wes_desk / "desk.bill")
        if wes_hello_sha256 != expected_hello_sha256 or wes_bill_sha256 != expected_bill_sha256:
            raise RuntimeError("SHA-256 mismatch on ~wes installed %commonwealth files")

        # Test 10 tamper & verification controls:
        # (a) 1-byte mutation fails sha256sum --check
        tamper_dir = scratch / "tamper-control"
        tamper_dir.mkdir(parents=True, exist_ok=True)
        tamper_file = tamper_dir / "hello.hoon"
        orig_bytes = (wes_desk / "app" / "hello.hoon").read_bytes()
        (tamper_dir / "expected.sha256").write_text(f"{expected_hello_sha256}  hello.hoon\n", encoding="utf-8")
        mutated = bytearray(orig_bytes)
        mutated[-1] = ord(" ") if mutated[-1] != ord(" ") else ord("\n")
        tamper_file.write_bytes(bytes(mutated))
        sha_proc = subprocess.run(
            ["sha256sum", "--check", "expected.sha256"],
            cwd=tamper_dir,
            capture_output=True,
            text=True,
            check=False,
        )
        if sha_proc.returncode == 0:
            raise RuntimeError("Modified hello.hoon unexpectedly passed sha256sum --check")

        # (b) Clay %cz Merkle hash change & invalid Hoon compile rejection in a scratch %tamper desk on ~wes.
        send_and_wait_buf(active_ships, wes, "|merge %tamper our %commonwealth", "merged", 20.0, "~wes merge %tamper")
        wes.send_line("|mount %tamper")
        wes_tamper_desk = op_d_pier / "tamper"
        poll_until(active_ships, lambda: (wes_tamper_desk / "app" / "hello.hoon").is_file(), 20.0, "~wes mount %tamper")
        (wes_tamper_desk / "app" / "hello.hoon").write_bytes(orig_bytes + b":: 1-byte-tamper\n")
        send_and_wait_buf(active_ships, wes, "|commit %tamper", "/app/hello/hoon", 15.0, "~wes commit 1-byte %tamper")
        tamper_cz = wes.scry_cz("tamper")
        if tamper_cz == wes_cz:
            raise RuntimeError("Clay %cz hash failed to change after modifying hello.hoon")

        # Replace with invalid Hoon syntax and verify Clay/Gall rejects installation.
        (wes_tamper_desk / "app" / "hello.hoon").write_text(":: invalid tamper\n!!invalid-hoon-syntax!!\n", encoding="utf-8")
        send_and_wait_buf(active_ships, wes, "|commit %tamper", "/app/hello/hoon", 15.0, "~wes commit invalid %tamper")
        booted_before = wes.clean_buf.count("gall: booted")
        tamper_install_start = len(wes.clean_buf)
        wes.send_line("|install our %tamper")
        poll_until(
            active_ships,
            lambda: "syntax error" in wes.clean_buf[tamper_install_start:] or "hoon" in wes.clean_buf[tamper_install_start:],
            20.0,
            "Clay/Gall rejection of invalid tampered hello.hoon",
        )
        time.sleep(1.5)
        wes.read_available()
        if wes.clean_buf.count("gall: booted") != booted_before:
            raise RuntimeError("Invalid tampered desk unexpectedly booted a Gall agent")
        # Send Ctrl-U to clear any buffered sole prompt line after |install error on %tamper.
        os.write(wes.master_fd, b"\x15")
        time.sleep(0.3)
        wes.read_available()
        (output / "tamper-check.log").write_text(
            f"sha256_expected={expected_hello_sha256}\n"
            f"sha256_wes={wes_hello_sha256}\n"
            f"sha256_modified_exit={sha_proc.returncode}\n"
            f"sha256_modified_out={sha_proc.stdout.strip()}\n"
            f"clay_cz_expected={wes_cz}\n"
            f"clay_cz_modified={tamper_cz}\n"
            f"clay_invalid_install_rejected=True\n",
            encoding="utf-8",
        )
        print(f"~wes installed %commonwealth from ~nec in {wes_install_from_nec_s}s and passed Test 10 tamper controls")

        # 10. Test 11: ~wes syncs state from ~nec and verifies pre-founder ~bud greeting.
        wes.send_line(":hello [%follow ~nec]")
        wes_sync_state, wes_sync_s = wait_scry(
            active_ships,
            wes,
            lambda d: "~wes" in d["pubkeys"]
            and any(p["author"] == "~bud" and p["scope"] == "alpha" and p["text"] == pre_alpha_msg for p in d["posts"])
            and len(d["sealed"]) == 1,
            25.0,
            "~wes sync pre-founder state from ~nec",
        )
        # Confirm ~wes cannot decrypt ~zod -> ~bud sealed envelope either.
        wes.send_line(f":hello [%decrypt-sealed {env_seq}]")
        wes_dec_state, _ = wait_scry(
            active_ships,
            wes,
            lambda d: d["last_status"] in ("decrypt-failed", "decrypt-ok"),
            15.0,
            "~wes negative decrypt attempt",
        )
        if wes_dec_state["last_status"] != "decrypt-failed":
            raise RuntimeError(f"~wes unexpectedly decrypted sealed payload: {wes_dec_state}")
        print(f"~wes synced pre-founder greeting and sealed ledger from ~nec in {wes_sync_s}s")

        # 11. Test 09: Surviving steward ~nec revokes %alpha from ~bud; %control still works.
        nec.send_line(":hello [%revoke-scope ~bud %alpha]")
        _, revoke_alpha_s = wait_scry(
            active_ships,
            wes,
            lambda d: "alpha" not in d["members"]["~bud"]["scopes"] and "control" in d["members"]["~bud"]["scopes"],
            20.0,
            "~wes sync %alpha revocation",
        )
        wait_scry(
            active_ships,
            bud_post,
            lambda d: "alpha" not in d["members"]["~bud"]["scopes"],
            20.0,
            "~bud sync %alpha revocation",
        )

        bud_post.send_line(f":hello [%publish %alpha 'Commonwealth Hello {run_token} retry-alpha']")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_pub"] == {"scope": "alpha", "ok": False},
            20.0,
            "~nec rejects revoked %alpha retry",
        )
        bud_post.send_line(f":hello [%probe-post ~wes %alpha 'Commonwealth Hello {run_token} probe-wes-alpha']")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_pub"] == {"scope": "alpha", "ok": False},
            20.0,
            "~wes rejects revoked %alpha probe",
        )

        control_msg = f"Commonwealth Hello {run_token} control-preserved"
        bud_post.send_line(f":hello [%publish %control '{control_msg}']")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_pub"] == {"scope": "control", "ok": True},
            20.0,
            "~bud %control publish ack",
        )
        wait_scry(
            active_ships,
            wes,
            lambda d: any(p["scope"] == "control" and p["text"] == control_msg for p in d["posts"]),
            20.0,
            "~wes sync %control post",
        )
        print(f"Verified Test 09 %alpha revocation (prop {revoke_alpha_s}s) and preserved %control grant")

        # 12. Test 07: Surviving steward ~nec revokes ~bud's membership; ~bud's @p identity persists.
        nec.send_line(":hello [%revoke-member ~bud]")
        _, revoke_member_s = wait_scry(
            active_ships,
            wes,
            lambda d: not d["members"]["~bud"]["active"],
            20.0,
            "~wes sync ~bud membership revocation",
        )
        bud_post.send_line(f":hello [%publish %control 'Commonwealth Hello {run_token} post-member-revoked']")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_pub"] == {"scope": "control", "ok": False},
            20.0,
            "~nec rejects post-revocation member write",
        )
        bud_post.send_line(f":hello [%probe-post ~wes %control 'Commonwealth Hello {run_token} probe-wes-revoked']")
        wait_scry(
            active_ships,
            bud_post,
            lambda d: d["last_pub"] == {"scope": "control", "ok": False},
            20.0,
            "~wes rejects post-revocation member probe",
        )

        identity_msg = f"Commonwealth Hello {run_token} identity-persists"
        bud_post.send_line(f"|hi ~wes '{identity_msg}'")
        poll_until(
            active_ships,
            lambda: "hi ~wes successful" in bud_post.clean_buf and f"< ~bud: {identity_msg}" in wes.clean_buf,
            30.0,
            "~bud continuing @p identity proof via direct Ames |hi ~wes",
        )
        print(f"Verified Test 07 membership revocation (prop {revoke_member_s}s) and continuing ~bud @p identity")

        # 13. Test 03 + Test 04: Surviving steward ~nec admits ~wes post-founder and ~wes publishes greeting.
        nec.send_line(":hello [%admit ~wes]")
        wait_scry(active_ships, nec, lambda d: "~wes" in d["members"] and d["members"]["~wes"]["active"], 15.0, "admit ~wes")
        nec.send_line(":hello [%grant ~wes %post-founder]")
        wait_scry(
            active_ships,
            wes,
            lambda d: "~wes" in d["members"] and "post-founder" in d["members"]["~wes"]["scopes"],
            20.0,
            "~wes sync post-founder admission and grant",
        )
        post_founder_msg = f"Commonwealth Hello {run_token} post-founder-wes"
        wes.send_line(f":hello [%publish %post-founder '{post_founder_msg}']")
        wait_scry(
            active_ships,
            wes,
            lambda d: d["last_pub"] == {"scope": "post-founder", "ok": True},
            20.0,
            "~wes post-founder publish ack",
        )
        final_nec_state, _ = wait_scry(
            active_ships,
            nec,
            lambda d: any(p["author"] == "~wes" and p["scope"] == "post-founder" and p["text"] == post_founder_msg for p in d["posts"]),
            20.0,
            "~nec sync ~wes post-founder greeting",
        )
        final_bud_state, _ = wait_scry(
            active_ships,
            bud_post,
            lambda d: any(p["author"] == "~wes" and p["scope"] == "post-founder" and p["text"] == post_founder_msg for p in d["posts"]),
            20.0,
            "~bud sync ~wes post-founder greeting",
        )
        print("Verified Test 03 & Test 04 post-founder admission and greeting replication")

        # Sample peak RSS and cleanly shut down remaining ships.
        for sh in list(active_ships):
            sh.sample_rss_mib()
        nec_peak_rss = nec.peak_rss_mib
        bud_peak_rss = bud_post.peak_rss_mib
        wes_peak_rss = wes.peak_rss_mib

        for sh in list(active_ships):
            rc = sh.shutdown()
            active_ships.remove(sh)
            if rc != 0:
                raise RuntimeError(f"Nonzero clean shutdown status for {sh.name}: {rc}")

        nec_disk = dir_footprint_mib(op_b_pier)
        bud_disk = dir_footprint_mib(op_c_migrated_pier)
        wes_disk = dir_footprint_mib(op_d_pier)

        summary = {
            "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "run_token": run_token,
            "vere_version": "vere-v4.6",
            "kelvin": sys_kelvin_src.read_text(encoding="utf-8").strip(),
            "mode": "fake-key loopback (-F) 3+1 ship topology inside unshare --net",
            "nonfake_comet_offline": nonfake,
            "code_metrics": {
                "hello_hoon": hoon_loc,
                "hello_hoon_sha256": expected_hello_sha256,
                "desk_bill_sha256": expected_bill_sha256,
            },
            "timings_s": {
                "concurrent_3ship_boot": boot_3_s,
                "zod_install_commonwealth": zod_install_s,
                "nec_and_bud_clay_install_from_zod": install_3_s,
                "bud_migrated_restart": bud_restart_s,
                "wes_post_founder_boot": wes_boot_s,
                "wes_clay_install_from_nec": wes_install_from_nec_s,
                "wes_hello_state_sync": wes_sync_s,
                "alpha_revocation_prop": revoke_alpha_s,
                "member_revocation_prop": revoke_member_s,
            },
            "resources": {
                "peak_rss_mib": {
                    "zod": zod_peak_rss,
                    "nec": nec_peak_rss,
                    "bud_cold_boot": bud_pre_peak_rss,
                    "bud_migrated_restart": bud_peak_rss,
                    "wes": wes_peak_rss,
                },
                "pier_footprint_mib": {
                    "zod": zod_disk,
                    "nec": nec_disk,
                    "bud": bud_disk,
                    "wes": wes_disk,
                },
            },
            "clay_verification": {
                "zod_cz": zod_cz,
                "nec_cz": nec_cz,
                "bud_cz": bud_cz,
                "wes_cz": wes_cz,
                "tamper_modified_cz": tamper_cz,
                "wes_hello_sha256": wes_hello_sha256,
                "wes_bill_sha256": wes_bill_sha256,
                "modified_sha256_exit_code": sha_proc.returncode,
                "invalid_hoon_install_rejected": True,
            },
            "encrypted_correspondence": {
                "mechanism": "Curve25519 ECDH (ed:crypto) + Ed25519 (crub:crypto) + AES-256-CTR + HMAC-SHA256 over Ames",
                "envelope_seq": env_seq,
                "sender": env["sender"],
                "recipient": env["recipient"],
                "intermediary": "~nec",
                "cipher_hex_len": len(env["cipher_hex"]),
                "intermediary_decrypt_status": nec_dec_state["last_status"],
                "intermediary_disk_plaintext_hits": nec_disk_token_hits,
                "recipient_decrypt_status": bud_dec_state["last_status"],
                "wes_decrypt_status": wes_dec_state["last_status"],
            },
            "ships": {
                "zod": {"operator_dir": "operator-a/zod", "ames_port": zod.ames_port, "lens_port": zod.lens_port, "deleted_after_phase_1": True},
                "nec": {"operator_dir": "operator-b/nec", "ames_port": nec.ames_port, "lens_port": nec.lens_port},
                "bud_pre": {"operator_dir": "operator-c/bud", "ames_port": bud.ames_port, "lens_port": bud.lens_port, "boot_event": bud_pre_event},
                "bud_post": {"operator_dir": "operator-c-migrated/bud", "ames_port": bud_post.ames_port, "lens_port": bud_post.lens_port, "boot_event": bud_post_event},
                "wes": {"operator_dir": "operator-d/wes", "ames_port": wes.ames_port, "lens_port": wes.lens_port},
            },
            "ledger_final": {
                "seq": final_nec_state["seq"],
                "stewards": sorted(final_nec_state["stewards"]),
                "posts_count": len(final_nec_state["posts"]),
                "bud_posts_count": len(final_bud_state["posts"]),
                "wes_sync_posts_before_post_founder": len(wes_sync_state["posts"]),
            },
            "checks": {
                "concurrent_3ship_boot": True,
                "clay_install_from_zod": True,
                "clay_cz_and_sha256_match_across_ships": True,
                "pre_founder_alpha_accepted": True,
                "pre_founder_beta_denied": True,
                "sealed_correspondence_intermediary_blind_and_bud_decrypted": True,
                "founder_zod_stopped_and_deleted": True,
                "bud_pier_migrated": True,
                "queued_while_stopped_delivered_on_restart": True,
                "wes_booted_clean_post_founder": True,
                "wes_clay_install_from_nec_without_zod": True,
                "tamper_sha256_and_clay_cz_and_compile_rejected": True,
                "wes_recovered_pre_founder_greeting": True,
                "alpha_revoked_and_denied_at_nec_and_wes": True,
                "control_scope_preserved": True,
                "bud_membership_revoked_and_writes_denied": True,
                "bud_identity_persisted_via_ames_hi_wes": True,
                "wes_admitted_and_published_post_founder": True,
            },
        }
        (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        print("All 3+1 ship Commonwealth Hello checks passed!")
        return 0
    finally:
        for ship in list(active_ships):
            try:
                ship.shutdown(timeout=5.0)
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
