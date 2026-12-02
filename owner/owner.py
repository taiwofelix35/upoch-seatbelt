#!/usr/bin/env python3
"""
Run an owner-only `upoch` command in a pseudo-terminal and answer its prompts.

Upoch's owner commands (init, register, rules, handover, ...) refuse to run unless stdin and stdout are a
real terminal, so that the guarded agent cannot configure itself. This driver is the OWNER's operator: it is
run by the owner's coding assistant on the owner's explicit instruction, never by the agent under guard
(that agent is a separate process with no shell and no tool that changes rules).

    owner.py [--env NAME=VALUE]... <prompt-regex>::<answer>... -- <command> [args...]

Each "<prompt-regex>::<answer>" is used once, in order: when the regex is seen in the output, the answer is
typed followed by Enter. An answer of "env:NAME" types the value of the environment variable NAME (for
secrets: nothing is echoed to this script's own output). An answer of "CTRL-C" sends ^C.
Exit status: the child's.
"""
import os, pty, re, select, signal, sys, time


def main() -> int:
    argv = sys.argv[1:]
    sep = argv.index("--")
    steps = []
    for a in argv[:sep]:
        pat, ans = a.split("::", 1)
        steps.append((re.compile(pat.encode()), ans.encode()))
    cmd = argv[sep + 1 :]

    pid, fd = pty.fork()
    if pid == 0:
        os.execvp(cmd[0], cmd)

    buf = b""
    hidden = []  # bytes to print instead of the secret, if any
    si = 0
    deadline = time.time() + 900
    status = None
    while time.time() < deadline:
        r, _, _ = select.select([fd], [], [], 0.5)
        if fd in r:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b""
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
            buf += data
            if si < len(steps):
                pat, ans = steps[si]
                if pat.search(buf):
                    time.sleep(0.4)
                    if ans == b"CTRL-C":
                        os.write(fd, b"\x03")
                    elif ans.startswith(b"env:"):
                        v = os.environ.get(ans[4:].decode(), "")
                        if not v:
                            print(f"\n[owner.py] environment variable {ans[4:].decode()} is empty", file=sys.stderr)
                            os.kill(pid, signal.SIGTERM)
                            break
                        os.write(fd, v.encode() + b"\r")
                    else:
                        os.write(fd, ans + b"\r")
                    buf = b""
                    si += 1
        w, st = os.waitpid(pid, os.WNOHANG)
        if w == pid:
            status = st
            # drain whatever is left
            while True:
                r, _, _ = select.select([fd], [], [], 0.3)
                if fd not in r:
                    break
                try:
                    data = os.read(fd, 65536)
                except OSError:
                    break
                if not data:
                    break
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
            break
    if status is None:
        w, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
    if si < len(steps):
        print(f"\n[owner.py] warning: {len(steps) - si} prompt(s) never appeared", file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
