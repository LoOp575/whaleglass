#!/usr/bin/env python3
"""Mini SSH client (paramiko) untuk git push via deploy key — drop-in GIT_SSH_COMMAND.
Digunakan karena sandbox tidak punya ssh binary. Menerima argumen gaya ssh:
  <wrapper> [-o key=val ...] [-p port] host git-receive-pack '<repo>'
"""
import sys
import threading

sys.path.append("/home/z/.local/lib/python3.13/site-packages")

import paramiko

KEY_FILE = "/home/z/my-project/wg_deploy_key"


def main() -> None:
    args = sys.argv[1:]
    host = None
    cmd_parts = []
    i = 0
    while i < len(args):
        a = args[i]
        if a == "-o":
            i += 2
            continue
        if a == "-p":
            i += 2
            continue
        if host is None:
            host = a
        else:
            cmd_parts.append(a)
        i += 1
    cmd = " ".join(cmd_parts)

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        host,
        username="git",
        key_filename=KEY_FILE,
        allow_agent=False,
        look_for_keys=False,
        port=22,
        timeout=30,
    )
    stdin, stdout, stderr = client.exec_command(cmd)

    def pump_in():
        try:
            while True:
                data = sys.stdin.buffer.read(65536)
                if not data:
                    break
                stdin.write(data)
                stdin.flush()
        except Exception:
            pass
        finally:
            try:
                stdin.channel.shutdown_write()
            except Exception:
                pass

    def pump_err():
        try:
            while True:
                data = stderr.channel.recv(65536)
                if not data:
                    break
                sys.stderr.buffer.write(data)
                sys.stderr.buffer.flush()
        except Exception:
            pass

    t_in = threading.Thread(target=pump_in, daemon=True)
    t_err = threading.Thread(target=pump_err, daemon=True)
    t_in.start()
    t_err.start()

    try:
        while True:
            data = stdout.channel.recv(65536)
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
    except Exception:
        pass

    code = stdout.channel.recv_exit_status()
    t_in.join(timeout=5)
    t_err.join(timeout=5)
    client.close()
    sys.exit(code)


if __name__ == "__main__":
    main()
