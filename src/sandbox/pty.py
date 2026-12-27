# Runs a shell on a pseudo-terminal inside the sandbox. Input is one JSON object per line:
# {"i": "typed text"} or {"r": [columns, rows]}. Output is raw bytes.
import fcntl, json, os, pty, select, struct, sys, termios

cols, rows = int(sys.argv[1]), int(sys.argv[2])
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "--norc", "-i"])

def size(c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))

size(cols, rows)
pending = b""
while True:
    ready, _, _ = select.select([fd, 0], [], [])
    if fd in ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            break
        pending += data
        *lines, pending = pending.split(b"\n")
        for line in lines:
            message = json.loads(line)
            if "r" in message:
                size(*message["r"])
            else:
                text = message["i"].encode()
                while text:
                    text = text[os.write(fd, text):]
