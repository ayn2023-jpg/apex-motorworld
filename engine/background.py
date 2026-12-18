"""Bounded background workers for operations that may outlive a window."""

from concurrent.futures import Future
from queue import SimpleQueue
from threading import Thread


class Workers:
    def __init__(self, name, count):
        self.queue = SimpleQueue()
        for _ in range(count):
            Thread(name=name, target=self._run, daemon=True).start()

    def submit(self, function, *args):
        future = Future()
        self.queue.put((future, function, args))
        return future

    def _run(self):
        while True:
            future, function, args = self.queue.get()
            if future.set_running_or_notify_cancel():
                try:
                    future.set_result(function(*args))
                except Exception as error:
                    future.set_exception(error)


terrain_workers = Workers("terrain", 3)
asset_workers = Workers("assets", 2)
service_workers = Workers("services", 2)
