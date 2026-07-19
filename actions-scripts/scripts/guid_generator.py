from __future__ import annotations

import uuid

from action_interface import ActionScript, ScriptContext


class Script(ActionScript):
    def run(self, context: ScriptContext):
        value = str(uuid.uuid4())
        return {
            "type": "guid",
            "value": value,
            "text": f"生成したGUID: {value}",
        }
