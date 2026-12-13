"""Start the actual decapm API with a temporary database for UI tests."""

import os
from pathlib import Path
import signal
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from app import main


def stop_server(_signum, _frame):
    raise KeyboardInterrupt


signal.signal(signal.SIGTERM, stop_server)

with TemporaryDirectory(prefix="afterbell-ui-") as directory:
    os.environ["AFTERBELL_DB"] = str(Path(directory) / "ui.sqlite3")
    main()
