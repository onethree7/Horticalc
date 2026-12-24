"""Call SciPy's HiGHS solvers without freezing the process on Windows.

HiGHS keeps worker threads for every thread that calls it and joins them when
that thread ends. Windows holds a process-wide lock at that moment, so the join
can wait forever and no new thread starts any more. The server ends idle threads
all the time. HiGHS therefore runs in one thread that lasts as long as the process.
"""

from __future__ import annotations

import os
import threading
from concurrent.futures import Future
from queue import SimpleQueue
from typing import Any, Callable

from scipy import optimize

_KEEP_THREAD = os.name == "nt"
_start_lock = threading.Lock()
_calls: SimpleQueue[tuple[Future, Callable[..., Any], tuple, dict]] = SimpleQueue()
_thread: threading.Thread | None = None


def _run_calls() -> None:
    while True:
        future, function, args, kwargs = _calls.get()
        try:
            future.set_result(function(*args, **kwargs))
        except BaseException as exc:
            future.set_exception(exc)
        del future, function, args, kwargs


def _call(function: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    global _thread
    if not _KEEP_THREAD:
        return function(*args, **kwargs)
    with _start_lock:
        if _thread is None:
            _thread = threading.Thread(target=_run_calls, name="horticalc-highs", daemon=True)
            _thread.start()
    future: Future = Future()
    _calls.put((future, function, args, kwargs))
    return future.result()


def linprog(*args: Any, **kwargs: Any) -> Any:
    return _call(optimize.linprog, *args, **kwargs)


def milp(*args: Any, **kwargs: Any) -> Any:
    return _call(optimize.milp, *args, **kwargs)
