#!/usr/bin/env python3
"""Minimal PTY bridge for Bun.

Forks the given command on a new PTY, then relays stdin/stdout bytes
between the controlling process (Bun) and the child's PTY.

Usage:
    pty-bridge.py <cmd> [args...]

This exists because BSD `script(1)` calls `tcgetattr` on stdin and
Bun.spawn's pipe is a socket, not a TTY — so `script` fails with
"Operation not supported on socket". Python's `pty` module handles
everything natively without inheriting the parent's TTY.
"""
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_size(fd: int, rows: int, cols: int) -> None:
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    except OSError:
        pass


def main() -> int:
    if len(sys.argv) < 2:
        print("pty-bridge: missing command", file=sys.stderr)
        return 64

    cmd = sys.argv[1:]

    pid, fd = pty.fork()
    if pid == 0:
        # Child: exec the target command
        try:
            os.execvp(cmd[0], cmd)
        except OSError as e:
            print(f"exec failed: {e}", file=sys.stderr)
            os._exit(127)

    # Parent: initial 120x32
    set_size(fd, 32, 120)

    stdin_fd = sys.stdin.buffer.fileno()
    stdout_fd = sys.stdout.buffer.fileno()
    os.set_blocking(fd, False)
    os.set_blocking(stdin_fd, False)

    # Control channel: lines on stdin that start with "\x1bCTRL:" are treated
    # as JSON control frames (resize etc). Everything else is forwarded.
    ctrl_prefix = b"\x1bCTRL:"
    pending_stdin = bytearray()

    try:
        while True:
            r, _, _ = select.select([stdin_fd, fd], [], [], 0.5)

            if stdin_fd in r:
                try:
                    buf = os.read(stdin_fd, 8192)
                except OSError:
                    buf = b""
                if not buf:
                    break
                pending_stdin.extend(buf)
                # look for control frames
                while True:
                    idx = pending_stdin.find(ctrl_prefix)
                    if idx < 0:
                        # forward everything
                        if pending_stdin:
                            os.write(fd, bytes(pending_stdin))
                            pending_stdin.clear()
                        break
                    # forward bytes before the prefix
                    if idx > 0:
                        os.write(fd, bytes(pending_stdin[:idx]))
                    # find end of line
                    end = pending_stdin.find(b"\n", idx + len(ctrl_prefix))
                    if end < 0:
                        # incomplete, wait for more
                        pending_stdin[:] = pending_stdin[idx:]
                        break
                    payload = bytes(pending_stdin[idx + len(ctrl_prefix):end]).decode("utf-8", "replace").strip()
                    pending_stdin[:] = pending_stdin[end + 1:]
                    try:
                        # tiny JSON parser to avoid importing json for startup speed? import it.
                        import json as _json
                        obj = _json.loads(payload)
                        if obj.get("t") == "resize":
                            set_size(fd, int(obj.get("rows", 32)), int(obj.get("cols", 120)))
                    except Exception:
                        pass

            if fd in r:
                try:
                    data = os.read(fd, 16384)
                except OSError:
                    data = b""
                if not data:
                    break
                os.write(stdout_fd, data)
    except KeyboardInterrupt:
        pass
    finally:
        try:
            os.close(fd)
        except Exception:
            pass
        try:
            os.kill(pid, signal.SIGHUP)
        except ProcessLookupError:
            pass
        try:
            os.waitpid(pid, os.WNOHANG)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
