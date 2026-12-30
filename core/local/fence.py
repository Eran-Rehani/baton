# The fence on Linux around what a model runs without a question: python3 -I -S -c <this text> <file with what is allowed> <program> <arguments …>
# It gives up rights and then becomes the program. The kernel holds the rest to it, children included, and nobody can take it back:
#   Landlock   which files may be read, run and changed. What is not listed is closed.
#   seccomp    no network and no socket at all, so that no service of the desktop can be asked to do something outside.
# Neither needs root or a namespace, which Ubuntu keeps from ordinary programs since 23.10. It is a text inside the core and no file, so that there
# is nothing on the disk that could be changed. Used by core/local/exec.ts and core/claude-driver.ts.
#   In the file: {"read": [folders], "write": [folders and files], "net": false}. With "probe" instead of a file it only says whether it would work.
import ctypes
import json
import os
import platform
import struct
import sys

libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
CREATE, RULE, RESTRICT = 444, 445, 446  # the same numbers on every processor
EXEC, WRITE, READ, LIST, MAKE_CHAR, MAKE_BLOCK, REFER, TRUNCATE, IOCTL = 1, 2, 4, 8, 1 << 6, 1 << 11, 1 << 13, 1 << 14, 1 << 15
#: Without the third version of Landlock (Linux 6.2) a file could still be emptied.
OLDEST = 3


def stop(why):
    # The words by which Baton knows that the fence was in the way (`fenced` in core/local/tools.ts).
    sys.stderr.write("Operation not permitted: " + why + "\n")
    sys.exit(126)


def call(*a):
    r = libc.syscall(*[ctypes.c_long(x) if isinstance(x, int) else x for x in a])
    if r < 0:
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
    return r


def files(abi, read, write):
    every = (1 << 13) - 1 | REFER | TRUNCATE | (IOCTL if abi >= 5 else 0)
    # From version 6 on also: no signals to programs outside, no abstract sockets of others.
    attr = struct.pack("QQQ", every, 0, 3 if abi >= 6 else 0)
    size = 24 if abi >= 6 else 16 if abi >= 4 else 8
    rules = call(CREATE, ctypes.c_char_p(attr), size, 0)
    of_file = EXEC | WRITE | READ | TRUNCATE | IOCTL
    for paths, rights in ((read, EXEC | READ | LIST), (write, every & ~(MAKE_CHAR | MAKE_BLOCK))):
        for p in paths:
            try:
                fd = os.open(p, os.O_PATH | os.O_CLOEXEC)
            except OSError:
                continue  # gone meanwhile, or never there: then there is nothing to open
            try:
                r = rights & every & (~0 if os.path.isdir(p) else of_file)
                call(RULE, rules, 1, ctypes.c_char_p(struct.pack("=Qi", r, fd)), 0)
            finally:
                os.close(fd)
    call(RESTRICT, rules, 0)
    os.close(rules)


#: What is refused, by processor: the sign of its system calls, and socket, ptrace, the keys that the kernel keeps, and io_uring, which opens sockets too.
CALLS = {
    "x86_64": (0xC000003E, [41, 101, 248, 249, 250, 310, 311, 425]),
    "aarch64": (0xC00000B7, [198, 117, 217, 218, 219, 270, 271, 425]),
}


def calls():
    if platform.machine() not in CALLS:
        stop("there is no fence for this processor")
    arch, no = CALLS[platform.machine()]
    ins, kill, deny, allow = [], 0x80000000, 0x00050000 | 1, 0x7FFF0000

    def add(code, jt, jf, k):
        ins.append(struct.pack("HBBI", code, jt, jf, k))

    LOAD, EQ, GE, RET = 0x20, 0x15, 0x35, 0x06
    add(LOAD, 0, 0, 4)
    add(EQ, 1, 0, arch)
    add(RET, 0, 0, kill)  # calls of a 32-bit program have other numbers
    add(LOAD, 0, 0, 0)
    add(GE, len(no) + 1, 0, 0x40000000)  # the second set of numbers that Intel has
    for i, n in enumerate(no):
        add(EQ, len(no) - i, 0, n)
    add(RET, 0, 0, allow)
    add(RET, 0, 0, deny)
    code = b"".join(ins)
    buf = ctypes.create_string_buffer(code, len(code))
    prog = struct.pack("HxxxxxxQ", len(ins), ctypes.addressof(buf))
    if libc.prctl(22, 2, ctypes.c_char_p(prog), 0, 0):
        raise OSError(ctypes.get_errno(), "seccomp")


def main():
    try:
        abi = call(CREATE, None, 0, 1)
    except OSError:
        abi = 0
    if sys.argv[1] == "probe":
        print(abi)
        return
    try:
        with open(sys.argv[1], encoding="utf-8", errors="surrogateescape") as f:
            o = json.load(f)
    except (OSError, ValueError):
        stop("the fence does not know what is allowed")
    if abi < OLDEST:
        stop("this Linux is too old for the fence")
    if libc.prctl(38, 1, 0, 0, 0):  # no program gets more rights than its caller, sudo included
        stop("the fence does not hold")
    try:
        files(abi, o.get("read") or [], o.get("write") or [])
        if not o.get("net"):
            calls()
    except OSError as e:
        stop(f"the fence does not hold ({e})")
    os.closerange(3, 4096)
    try:
        os.execvp(sys.argv[2], sys.argv[2:])
    except OSError as e:
        sys.stderr.write(f"{sys.argv[2]}: {e.strerror}\n")
        sys.exit(127)


main()
