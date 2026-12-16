#!/usr/bin/env python3
"""Long jobs on Modal, off the Macs: each line of a jobs file in a container of its own, all at once.

A run is a folder, as under library-build/runs/ on the Mac mini: a frozen copy of the code, and what the jobs read and
write. It lives on the Modal volume "lizard-runs", and a container sees it at the path it has on the mini
(~/projects/poker/lizard/library-build/runs/RUN, with ~/projects/poker/lizard/.venv/bin/python), so a command written for
the mini runs as it is. Call it through scripts/cloud/lizard-cloud:

    lizard-cloud deploy                       # once, and after changing this file
    lizard-cloud put RUN DIR...               # folders or files into the run (compiled cores and caches left out)
    lizard-cloud go RUN SIZE JOBS [HOURS]     # JOBS: a file with one shell command a line; SIZE: the cores, 1 2 4 8 16 32
    lizard-cloud status RUN                   # each job: running, done or failed, and the last line of its log
    lizard-cloud wait RUN                     # the same, once all have ended (exit 1 if one failed)
    lizard-cloud stop RUN                     # its jobs still running, and the list of them cleared
    lizard-cloud get RUN PATH... --to DIR     # what the jobs wrote

Each job's output is in the run's logs/<batch>-<line>.log. A container that Modal takes back starts its job again, so a
job must go on from what it has written, as the builds and solves here do. Modal's monthly limit is shared with byegram,
whose site stops if it's reached: `go` prints the most its jobs can cost and refuses past $25 without --yes.

Never the AWS server for this: it has two cores, and the live trading bots run on them.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import modal

VOL = "lizard-runs"
HOME_RUNS = "/root/projects/poker/lizard/library-build/runs"
SIZES = {1: 2, 2: 4, 4: 8, 8: 16, 16: 32, 32: 64}                   # cores: GiB
CORE_H, GIB_H = 0.0473, 0.0080                                      # modal.com/pricing, December 2026
MAX_H = 24

app = modal.App("lizard-runs")
vol = modal.Volume.from_name(VOL, create_if_missing=True)
image = (modal.Image.debian_slim(python_version="3.12").apt_install("gcc", "libc6-dev", "time", "procps")
         .uv_pip_install("numpy==2.0.2", "treys==0.1.8")
         # (the cores are built with the source's flags and AVX2; heavy is the Macs' queue, and here there is none)
         .run_commands("printf '#!/bin/sh\\nexec gcc -march=x86-64-v3 -ffp-contract=off \"$@\"\\n' > /usr/local/bin/cc-v3",
                       "printf '#!/bin/sh\\nexec \"$@\"\\n' > /usr/local/bin/heavy",
                       "chmod +x /usr/local/bin/cc-v3 /usr/local/bin/heavy",
                       "mkdir -p /root/projects/poker/lizard/library-build /root/projects/poker/lizard/.venv/bin",
                       f"ln -s /vol {HOME_RUNS}",
                       "ln -s /usr/local/bin/python /root/projects/poker/lizard/.venv/bin/python")
         .env({"CC": "cc-v3", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1", "OPENBLAS_NUM_THREADS": "1",
               "OMP_NUM_THREADS": "1"}))


def _env() -> dict:
    """A job's environment. Modal sets OPENBLAS_NUM_THREADS and OMP_NUM_THREADS to the container's cores, over the image's
    1, and gto/native.py only sets them where unset: so every process of a job's pool started a BLAS thread a core, and 16
    workers on 16 cores ran a 6-max preflop iteration in 3.3 s where one process alone takes 0.2 (2026-12-15, run
    w27-malloc). Held to one here; a command that wants more exports its own. glibc's malloc kept from handing numpy's big
    arrays back to the sandbox's kernel at every free: 0.21 -> 0.15 s an iteration alone, the same peak memory."""
    env = dict(os.environ, OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    for k, v in (("MALLOC_MMAP_THRESHOLD_", "4294967296"), ("MALLOC_TRIM_THRESHOLD_", "8589934592"), ("MALLOC_TOP_PAD_", "268435456")):
        env.setdefault(k, v)
    return env


def _job(run: str, name: str, cmd: str, hours: float) -> dict:
    t0 = time.time()
    vol.reload()                          # (a container kept warm from the last batch doesn't see what was put since)
    d = Path(HOME_RUNS) / run
    (d / "logs").mkdir(exist_ok=True)
    with open(d / "logs" / f"{name}.log", "a") as log:
        log.write(f"[cloud] {time.strftime('%m-%d %H:%M', time.gmtime())}Z {cmd}\n")
        log.flush()
        try:
            code = subprocess.run(["bash", "-c", cmd], cwd=d, env=_env(), stdout=log, stderr=subprocess.STDOUT,
                                  timeout=hours * 3600).returncode
        except subprocess.TimeoutExpired:
            code = 124
        log.write(f"[cloud] exit {code} after {(time.time() - t0) / 60:.1f} min\n")
    vol.commit()
    return {"code": code, "minutes": round((time.time() - t0) / 60, 1)}


def _of(cores: int) -> dict:
    return dict(image=image, volumes={"/vol": vol}, cpu=(cores, cores), memory=SIZES[cores] * 1024, timeout=MAX_H * 3600,
                max_containers=100)


@app.function(**_of(1))
def job1(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


@app.function(**_of(2))
def job2(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


@app.function(**_of(4))
def job4(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


@app.function(**_of(8))
def job8(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


@app.function(**_of(16))
def job16(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


@app.function(**_of(32))
def job32(run: str, name: str, cmd: str, hours: float) -> dict:
    return _job(run, name, cmd, hours)


def _calls(run: str) -> list:
    try:
        return json.loads(b"".join(vol.read_file(f"{run}/calls.json")))
    except (FileNotFoundError, modal.exception.NotFoundError):
        return []


def _keep(run: str, calls: list) -> None:
    tmp = Path(os.environ.get("TMPDIR", "/tmp")) / f"lizard-calls-{os.getpid()}.json"
    tmp.write_text(json.dumps(calls, indent=1))
    with vol.batch_upload(force=True) as b:
        b.put_file(str(tmp), f"{run}/calls.json")
    tmp.unlink()


def _one(run: str, c: dict) -> tuple:
    """A job's state and the last line it wrote."""
    try:
        r = modal.FunctionCall.from_id(c["id"]).get(timeout=0)
        say = f"done in {r['minutes']} min" if r["code"] == 0 else f"FAILED ({r['code']}) after {r['minutes']} min"
    except TimeoutError:
        say = "running"
    except Exception as e:  # noqa: BLE001  (cancelled, or the container died)
        say = f"FAILED ({type(e).__name__}: {str(e)[:80]})"
    try:
        lines = b"".join(vol.read_file(f"{run}/logs/{c['name']}.log")).decode(errors="replace").splitlines()
        return say, next((x for x in reversed(lines) if x.strip() and not x.startswith("[cloud] exit")), "")[:150]
    except Exception:  # noqa: BLE001  (nothing written yet)
        return say, ""


def main(argv: list) -> int:
    what, run, rest = argv[0], argv[1], argv[2:]
    if what == "go":
        yes = "--yes" in rest
        rest = [x for x in rest if x != "--yes"]
        size, jobs, hours = int(rest[0]), [x.strip() for x in open(rest[1]) if x.strip() and not x.startswith("#")], float(rest[2]) if len(rest) > 2 else 6
        most = len(jobs) * hours * (size * CORE_H + SIZES[size] * GIB_H)
        print(f"{len(jobs)} jobs of {size} cores, at most {hours:g} h each: at most ${most:.2f}")
        if most > 25 and not yes:
            print("past $25: --yes to go on")
            return 2
        fn = modal.Function.from_name("lizard-runs", f"job{size}")
        calls, batch = _calls(run), time.strftime("%m%d-%H%M%S")
        for i, cmd in enumerate(jobs):
            name = f"{batch}-{i:03d}"
            calls.append({"id": fn.spawn(run, name, cmd, hours).object_id, "name": name, "size": size, "cmd": cmd})
        _keep(run, calls)
        return 0
    if what == "stop":
        for c in _calls(run):
            modal.FunctionCall.from_id(c["id"]).cancel(terminate_containers=True)
        _keep(run, [])
        return 0
    if what == "status":
        calls, left, bad = _calls(run), 0, 0
        for c in calls:
            one = _one(run, c)
            left, bad = left + (one[0] == "running"), bad + one[0].startswith("FAILED")
            print(f"{c['name']}  {one[0]:<24} {c['cmd'][-70:]}\n    {one[1]}")
        print(f"{run}: {len(calls)} jobs, {left} running, {bad} failed")
        return 0
    if what == "wait":
        while True:
            says = [_one(run, c)[0] for c in _calls(run)]
            if "running" not in says:
                print(f"{run}: {len(says)} jobs, {sum(s.startswith('FAILED') for s in says)} failed")
                return int(any(s.startswith("FAILED") for s in says))
            time.sleep(30)
    raise SystemExit(__doc__)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
