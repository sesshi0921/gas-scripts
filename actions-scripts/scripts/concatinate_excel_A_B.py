from __future__ import annotations

from typing import Any, Dict, List

from action_interface import ActionScript, ScriptContext


class Script(ActionScript):
    """Build C-column values by concatenating the received A and B values."""

    def run(self, context: ScriptContext) -> Dict[str, Any]:
        action_input = context.payload.get("input")
        if not isinstance(action_input, dict):
            raise ValueError("client_payload.input must be an object")
        if action_input.get("schema") != "excel_ab_rows_v1":
            raise ValueError("input.schema must be excel_ab_rows_v1")

        source_rows = action_input.get("rows")
        if not isinstance(source_rows, list):
            raise ValueError("input.rows must be an array")

        output_rows: List[Dict[str, Any]] = []
        for item in source_rows:
            if not isinstance(item, dict):
                raise ValueError("each input row must be an object")
            row_number = item.get("row")
            if not isinstance(row_number, int) or row_number < 2:
                raise ValueError(f"invalid row number: {row_number!r}")
            a_value = "" if item.get("a") is None else str(item.get("a"))
            b_value = "" if item.get("b") is None else str(item.get("b"))
            output_rows.append({"row": row_number, "c": a_value + b_value})

        count = len(output_rows)
        return {
            "type": "excel_column_updates",
            "schema": "excel_c_column_v1",
            "rows": output_rows,
            "processed_rows": count,
            "text": f"{count}行のA列とB列を連結してC列へ設定しました。",
        }
