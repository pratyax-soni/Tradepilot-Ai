"""NSE paper-trading toolkit. It has no broker connection and cannot place orders."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_config(path=None):
    with open(path or ROOT / "config.json", encoding="utf-8") as f:
        return json.load(f)
