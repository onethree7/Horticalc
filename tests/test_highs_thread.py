from __future__ import annotations

import os
import subprocess
import sys
import threading

import numpy as np
import pytest
from scipy.optimize import Bounds

from horticalc import highs


@pytest.fixture
def kept_thread(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(highs, "_KEEP_THREAD", True)


def test_every_call_runs_in_the_same_lasting_thread(kept_thread: None) -> None:
    seen: list[int] = []

    def call() -> None:
        seen.append(highs._call(threading.get_ident))

    callers = [threading.Thread(target=call) for _ in range(8)]
    for caller in callers:
        caller.start()
    for caller in callers:
        caller.join()

    assert len(seen) == 8
    assert set(seen) == {highs._thread.ident}
    assert highs._thread.daemon and highs._thread.is_alive()


def test_results_and_errors_reach_the_caller(kept_thread: None) -> None:
    assert highs.linprog([1.0], A_ub=[[-1.0]], b_ub=[-2.0], method="highs").x[0] == pytest.approx(2.0)
    assert highs.milp([1.0], integrality=[1], bounds=Bounds(1.5, 9.0)).x[0] == pytest.approx(2.0)
    with pytest.raises(ValueError):
        highs.linprog([1.0], A_ub=np.ones((1, 2)), b_ub=[1.0])
    assert highs.linprog([1.0], method="highs").success, "An error leaves the thread running"


@pytest.mark.skipif(os.name != "nt", reason="Only Windows holds a lock while a thread ends")
def test_ending_a_calling_thread_keeps_the_process_alive() -> None:
    program = """
import threading
from horticalc.highs import linprog
stop = threading.Event()
def spin():
    while not stop.is_set():
        thread = threading.Thread(target=int)
        thread.start()
        thread.join()
spinners = [threading.Thread(target=spin) for _ in range(3)]
for thread in spinners:
    thread.start()
for _ in range(20):
    caller = threading.Thread(target=linprog, args=([1.0, 1.0], [[-1.0, -2.0], [-3.0, -1.0]], [-4.0, -5.0]))
    caller.start()
    caller.join()
stop.set()
for thread in spinners:
    thread.join()
"""
    for _ in range(3):
        subprocess.run([sys.executable, "-c", program], check=True, timeout=60)
