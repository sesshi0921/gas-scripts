from __future__ import annotations

import json
import random
from pathlib import Path

from action_interface import ActionScript, ScriptContext

DATA_PATH = Path(__file__).resolve().parents[1] / "data" / "tongue_twisters.json"


class Script(ActionScript):
    def run(self, context: ScriptContext):
        items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        if not isinstance(items, list) or not items:
            raise ValueError("tongue_twisters.json must be a non-empty array")
        index = random.randrange(len(items))
        value = items[index]
        return {
            "type": "tongue_twister",
            "index": index,
            "value": value,
            "text": f"今日の早口言葉: {value}",
        }
