from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Dict, Mapping


@dataclass(frozen=True)
class ScriptContext:
    """Execution context passed from GAS/GitHub Actions to action scripts."""

    request_id: str
    script_name: str
    payload: Mapping[str, Any]


class ActionScript(ABC):
    """Base interface for scripts executed by the generic GitHub Actions workflow.

    Implementations must be deterministic about their output schema: return a JSON-serializable
    dictionary. The runner wraps that dictionary into a common envelope consumed by GAS.
    """

    @abstractmethod
    def run(self, context: ScriptContext) -> Dict[str, Any]:
        """Execute the script and return a JSON-serializable result payload."""
        raise NotImplementedError
