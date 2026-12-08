#!/usr/bin/env python3
"""Run isolated Vere dual-ship loopback Ames and pier portability checks."""

from __future__ import annotations

import fcntl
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
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r")


def clean_text(raw: str) -> str:
    """Strip terminal escape sequences and carriage returns."""
    return ANSI_RE.sub("", raw)


def lens_dojo(port: int, expr: str, timeout: float = 10.0) -> str:
    """Evaluate a Dojo expression via Vere's loopback HTTP Lens endpoint."""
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


class VereShip:
    """Manage a single Vere ship process attached to a dedicated PTY."""

    def __init__(self, name: str, binary: Path, args: list[str], log_path: Path) -> None:
        self.name = name
        self.binary = binary
        self.args = args
        self.log_path = log_path
        self.raw_buf = ""
        self.clean_buf = ""
        master_fd, slave_fd = pty.openpty()
        fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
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
                chunk = os.read(self.master_fd, 4096)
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

    def shutdown(self, timeout: float = 15.0) -> int:
        """Request clean |exit via Dojo and ensure the process group terminates."""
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
            return round(time.monotonic() - start, 2)
    tails = "\n".join(f"--- {s.name} tail ---\n{s.clean_buf[-1500:]}" for s in ships)
    raise RuntimeError(f"Timed out after {timeout}s waiting for: {description}\n{tails}")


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


def main() -> int:
    if len(sys.argv) != 3:
        print("Usage: ship_experiment.py SCRATCH_DIR OUTPUT_DIR", file=sys.stderr)
        return 2

    scratch = Path(sys.argv[1]).resolve()
    output = Path(sys.argv[2]).resolve()
    binary = scratch / "vere-v4.6-linux-x86_64"
    pill = scratch / "urbit-v4.6.pill"
    run_token = f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{uuid.uuid4().hex[:8]}"
    state_marker = f"state-{run_token}"

    op_a_pier = scratch / "operator-a" / "zod"
    op_b_pier = scratch / "operator-b" / "nec"
    op_c_dir = scratch / "operator-c"
    op_c_pier = op_c_dir / "nec"
    op_a_pier.parent.mkdir(parents=True, exist_ok=True)
    op_b_pier.parent.mkdir(parents=True, exist_ok=True)
    op_c_dir.mkdir(parents=True, exist_ok=True)

    nonfake = run_nonfake_comet_check(binary, pill, scratch, output / "nonfake-comet.log")
    print(f"Verified offline non-fake comet block (exit {nonfake['exit_code']} in {nonfake['duration_s']}s)")

    active_ships: list[VereShip] = []
    try:
        zod = VereShip(
            "zod",
            binary,
            ["-F", "zod", "-B", str(pill), "--no-dock", "--http-port", "8080", "-c", str(op_a_pier)],
            output / "zod.log",
        )
        nec = VereShip(
            "nec-pre",
            binary,
            ["-F", "nec", "-B", str(pill), "--no-dock", "--http-port", "8081", "-c", str(op_b_pier)],
            output / "nec-pre.log",
        )
        active_ships.extend([zod, nec])

        boot_s = poll_until(
            active_ships,
            lambda: (
                "mesa: live on " in zod.clean_buf
                and "pier (" in zod.clean_buf
                and "): live" in zod.clean_buf
                and "mesa: live on " in nec.clean_buf
                and "pier (" in nec.clean_buf
                and "): live" in nec.clean_buf
            ),
            timeout=240.0,
            description="concurrent initial offline boot of ~zod and ~nec",
        )
        zod_mesa_port = zod.extract_int(r"mesa: live on (\d+) \(localhost only\)")
        nec_mesa_port = nec.extract_int(r"mesa: live on (\d+) \(localhost only\)")
        zod_lens_port = zod.extract_int(r"http: loopback live on http://localhost:(\d+)")
        nec_lens_port = nec.extract_int(r"http: loopback live on http://localhost:(\d+)")
        zod_id = lens_dojo(zod_lens_port, "our")
        nec_id = lens_dojo(nec_lens_port, "our")
        if zod_id != "~zod" or nec_id != "~nec":
            raise RuntimeError(f"Unexpected Lens ship IDs: zod={zod_id!r}, nec={nec_id!r}")
        print(
            f"Booted {zod_id} (Ames {zod_mesa_port}, Lens {zod_lens_port}) and "
            f"{nec_id} (Ames {nec_mesa_port}, Lens {nec_lens_port}) offline in {boot_s}s"
        )

        # Pin persistent Dojo state on ~nec and send pre-move Ames |hi from ~zod.
        pre_msg = f"Commonwealth Hello {run_token} pre-move"
        nec.send_line(f"=cw-state '{state_marker}'")
        zod.send_line(f"|hi ~nec '{pre_msg}'")
        pre_hi_s = poll_until(
            active_ships,
            lambda: (
                f"'{state_marker}'" in nec.clean_buf
                and "hi ~nec successful" in zod.clean_buf
                and f"< ~zod: {pre_msg}" in nec.clean_buf
            ),
            timeout=30.0,
            description="pre-move state pin and ~zod -> ~nec Ames |hi",
        )
        nec_pre_event = nec.extract_int(r"pier \((\d+)\): live")
        print(f"Pre-move Ames exchange and state pin verified in {pre_hi_s}s")

        # Shut down ~nec and confirm ~zod cannot complete a new |hi while ~nec is stopped.
        nec_rc = nec.shutdown()
        active_ships.remove(nec)
        if nec_rc != 0:
            raise RuntimeError(f"~nec pre-move shutdown exited with {nec_rc}")

        stopped_msg = f"Commonwealth Hello {run_token} while-stopped"
        hi_count_before = zod.clean_buf.count("hi ~nec successful")
        zod.send_line(f"|hi ~nec '{stopped_msg}'")
        time.sleep(3.0)
        zod.read_available()
        if zod.clean_buf.count("hi ~nec successful") != hi_count_before:
            raise RuntimeError("Observed unexpected ~nec acknowledgement while ~nec was stopped")
        print("Confirmed ~zod did not receive |hi acknowledgement while ~nec was stopped")

        # Migrate ~nec pier from operator-b to replacement operator-c path.
        shutil.move(str(op_b_pier), str(op_c_pier))
        if op_b_pier.exists() or not op_c_pier.is_dir():
            raise RuntimeError("Pier migration failed to move operator-b/nec to operator-c/nec")

        nec_post = VereShip(
            "nec-post",
            binary,
            ["--no-dock", "--http-port", "8082", str(op_c_pier)],
            output / "nec-post.log",
        )
        active_ships.append(nec_post)
        restart_s = poll_until(
            active_ships,
            lambda: (
                "mesa: live on " in nec_post.clean_buf
                and "pier (" in nec_post.clean_buf
                and "): live" in nec_post.clean_buf
            ),
            timeout=45.0,
            description="offline restart of migrated ~nec pier at operator-c",
        )
        nec_post_mesa_port = nec_post.extract_int(r"mesa: live on (\d+) \(localhost only\)")
        nec_post_lens_port = nec_post.extract_int(r"http: loopback live on http://localhost:(\d+)")
        nec_post_event = nec_post.extract_int(r"pier \((\d+)\): live")
        if nec_post_event < nec_pre_event:
            raise RuntimeError(f"Event regression after move: {nec_post_event} < {nec_pre_event}")
        if lens_dojo(nec_post_lens_port, "our") != "~nec":
            raise RuntimeError("Migrated pier reported unexpected ship identity")
        print(f"Restarted migrated ~nec at operator-c in {restart_s}s (event {nec_post_event})")

        # Verify persistent Dojo state and fresh bidirectional Ames after migration.
        post_n2z = f"Commonwealth Hello {run_token} post-move-nec-to-zod"
        post_z2n = f"Commonwealth Hello {run_token} post-move-zod-to-nec"
        nec_post.send_line("cw-state")
        nec_post.send_line(f"|hi ~zod '{post_n2z}'")
        zod.send_line(f"|hi ~nec '{post_z2n}'")
        post_s = poll_until(
            active_ships,
            lambda: (
                f"'{state_marker}'" in nec_post.clean_buf
                and "hi ~zod successful" in nec_post.clean_buf
                and f"< ~nec: {post_n2z}" in zod.clean_buf
                and f"< ~zod: {post_z2n}" in nec_post.clean_buf
                and zod.clean_buf.count("hi ~nec successful") >= hi_count_before + 1
            ),
            timeout=45.0,
            description="post-move state check and bidirectional Ames |hi",
        )
        queued_delivered = f"< ~zod: {stopped_msg}" in nec_post.clean_buf
        print(f"Verified migrated state and bidirectional Ames in {post_s}s (queued_delivered={queued_delivered})")

        zod_rc = zod.shutdown()
        nec_post_rc = nec_post.shutdown()
        active_ships.clear()
        if zod_rc != 0 or nec_post_rc != 0:
            raise RuntimeError(f"Nonzero clean shutdown status: zod={zod_rc}, nec_post={nec_post_rc}")

        summary = {
            "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "run_token": run_token,
            "vere_version": "vere-v4.6",
            "mode": "fake-key loopback (-F) inside unshare --net",
            "nonfake_comet_offline": nonfake,
            "timings_s": {
                "concurrent_initial_boot": boot_s,
                "pre_move_ames": pre_hi_s,
                "migrated_restart": restart_s,
                "post_move_verification": post_s,
            },
            "ships": {
                "zod": {
                    "operator_dir": "operator-a/zod",
                    "ames_port": zod_mesa_port,
                    "lens_port": zod_lens_port,
                    "lens_identity": zod_id,
                },
                "nec_pre": {
                    "operator_dir": "operator-b/nec",
                    "ames_port": nec_mesa_port,
                    "lens_port": nec_lens_port,
                    "lens_identity": nec_id,
                    "boot_event": nec_pre_event,
                },
                "nec_post": {
                    "operator_dir": "operator-c/nec",
                    "ames_port": nec_post_mesa_port,
                    "lens_port": nec_post_lens_port,
                    "boot_event": nec_post_event,
                },
            },
            "checks": {
                "pre_move_ames_hi": True,
                "stopped_peer_no_immediate_ack": True,
                "pier_migrated_between_operator_dirs": True,
                "state_marker_persisted": True,
                "queued_while_stopped_delivered_on_restart": queued_delivered,
                "post_move_nec_to_zod_hi": True,
                "post_move_zod_to_nec_hi": True,
            },
        }
        (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        return 0
    finally:
        for ship in list(active_ships):
            try:
                ship.shutdown(timeout=5.0)
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
