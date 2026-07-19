from __future__ import annotations

import argparse
import importlib
import json
import re
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Type

from action_interface import ActionScript, ScriptContext

SCRIPT_NAME_RE = re.compile(r"^[A-Za-z0-9_\-]+$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def load_payload(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    raw = path.read_text(encoding="utf-8").strip()
    if not raw:
        return {}
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise ValueError("payload JSON must be an object")
    return value


def find_script_class(script_name: str) -> Type[ActionScript]:
    if not SCRIPT_NAME_RE.fullmatch(script_name or ""):
        raise ValueError("script name must match ^[A-Za-z0-9_-]+$")

    module_name = f"scripts.{script_name}"
    try:
        module = importlib.import_module(module_name)
    except ModuleNotFoundError as exc:
        if exc.name == module_name:
            raise FileNotFoundError(f"script module not found: {module_name}") from exc
        raise

    cls = getattr(module, "Script", None)
    if cls is None:
        raise TypeError(f"{module_name} must expose class Script(ActionScript)")
    if not issubclass(cls, ActionScript):
        raise TypeError(f"{module_name}.Script must inherit ActionScript")
    return cls


def build_envelope(
    *,
    request_id: str,
    script_name: str,
    ok: bool,
    status: str,
    output: Any = None,
    error_code: str | None = None,
    error_message: str | None = None,
    details: Dict[str, Any] | None = None,
) -> Dict[str, Any]:
    return {
        "request_id": request_id,
        "script_name": script_name,
        "ok": ok,
        "status": status,
        "output": output,
        "error": None
        if ok
        else {
            "code": error_code or "SCRIPT_FAILED",
            "message": error_message or "script failed",
            "details": details or {},
        },
        "completed_at": utc_now_iso(),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run a GAS-dispatched action script")
    parser.add_argument("--script", required=True)
    parser.add_argument("--request-id", required=True)
    parser.add_argument("--payload-file", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()

    args.output.parent.mkdir(parents=True, exist_ok=True)
    script_name = args.script.strip()
    request_id = args.request_id.strip()

    try:
        payload = load_payload(args.payload_file)
        script_cls = find_script_class(script_name)
        context = ScriptContext(request_id=request_id, script_name=script_name, payload=payload)
        result = script_cls().run(context)
        envelope = build_envelope(
            request_id=request_id,
            script_name=script_name,
            ok=True,
            status="completed",
            output=result,
        )
        exit_code = 0
    except FileNotFoundError as exc:
        envelope = build_envelope(
            request_id=request_id,
            script_name=script_name,
            ok=False,
            status="error",
            error_code="SCRIPT_NOT_FOUND",
            error_message=str(exc),
        )
        exit_code = 2
    except Exception as exc:  # noqa: BLE001 - the envelope must preserve failures for GAS
        envelope = build_envelope(
            request_id=request_id,
            script_name=script_name,
            ok=False,
            status="error",
            error_code=exc.__class__.__name__,
            error_message=str(exc),
            details={"traceback": traceback.format_exc()},
        )
        exit_code = 1

    args.output.write_text(json.dumps(envelope, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
