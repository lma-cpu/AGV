"""AI Overseer Assistant — local OpenAI-compatible model integration for chat."""

from __future__ import annotations

import asyncio
import re
from typing import Optional

import httpx

from .scenarios import ScenarioSpec, summarize_result


# ---------------------------------------------------------------------------
# Rule-based planner intent parsing (the reliable path; LLM tool-calling would
# layer on top of this for models that support it)
# ---------------------------------------------------------------------------

PLAN_KEYWORDS = (
    "what if",
    "simulate",
    "scenario",
    "sweep",
    "compare",
    "more agv",
    "add ",
    "fleet",
    "dijkstra",
    "astar",
    "a*",
    "round robin",
    "nearest",
    "highest battery",
    "assignment",
    "battery threshold",
    "battery",
    "charge rate",
    "charging station",
    "remove charge",
    "disable charge",
    "keep ",
    "close ",
    "block ",
    "shut ",
    "arrival rate",
    "task rate",
    "per minute",
)


def parse_plan_intent(message: str) -> Optional[dict]:
    """Return a planner intent ({kind, overrides|param|values}) or None if the
    message is not a planner question."""
    text = message.lower()
    if not any(k in text for k in PLAN_KEYWORDS):
        return None

    overrides: dict = {}

    # Fleet size: "add 3 more AGVs" / "simulate adding 4 vehicles" (delta) or "use 8 AGVs" (absolute)
    m = re.search(r"(?:add|adding|adds|additional|more)\s+(\d+)\s*(?:more\s+)?(?:agv|agvs|vehicles|trucks)", text)
    if m:
        overrides["fleet_size_delta"] = int(m.group(1))
    else:
        m = re.search(r"(?:^|with|use|run|simulate)\D{0,12}(\d+)\s*(?:agv|agvs|vehicles|trucks)\b", text)
        if m:
            overrides["fleet_size"] = int(m.group(1))
        elif re.search(r"(?:add|adding|adds|additional|more)\s+(?:more\s+)?(?:agv|agvs|vehicles|trucks)", text):
            return {"kind": "sweep", "param": "fleet_size", "values": []}

    # Battery threshold
    m = re.search(r"batter(?:y|ies).{0,20}?(?:below|under|threshold|to|at)?\s*(\d+)", text)
    if not m:
        m = re.search(r"(\d+)\s*%\s*.{0,8}(?:batter)", text)
    if m:
        overrides["battery_threshold"] = int(m.group(1))

    # Charging stations mentioned by number
    mentioned = [f"Charge-{int(n)}" for n in re.findall(r"charge[\s-]*(\d+)", text)]
    if re.search(r"(?:remove|disable|close|shut|drop|turn off)\s+(?:all\s+)?charging", text):
        overrides["charging_stations"] = []
    elif mentioned:
        if re.search(r"(?:remove|disable|close|shut|drop|turn off)", text):
            overrides["charging_stations_remove"] = mentioned
        elif re.search(r"(?:only|keep|just|exactly)", text):
            overrides["charging_stations_keep"] = mentioned

    # Closed roads / blocked lanes ("close the lane between M-0 and S-1", "close QC-1 M-1")
    node = r"[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*"
    m = re.search(
        rf"(?:close|block|cut|shut(?: down)?|close off)\s+(?:the\s+)?"
        rf"(?:(?:road|lane|edge|segment|route|path)\s+)?"
        rf"(?:(?:between|from)\s+)?({node})\s*(?:and|to|&\s*)?\s*({node})",
        text,
    )
    if m:
        overrides["closed_edges"] = [[m.group(1).upper(), m.group(2).upper()]]

    # Algorithm
    if "dijkstra" in text:
        overrides["algorithm"] = "dijkstra"
    elif "astar" in text or "a*" in text:
        overrides["algorithm"] = "astar"

    # Assignment policy
    if "round robin" in text:
        overrides["assignment_policy"] = "round_robin"
    elif "nearest" in text:
        overrides["assignment_policy"] = "nearest"
    elif "highest battery" in text:
        overrides["assignment_policy"] = "highest_battery"

    # Charge rate
    m = re.search(r"(?:charge|charging|recharge)\s*(?:rate)?\s*(\d+)", text)
    if m:
        overrides["charge_rate"] = float(m.group(1))

    # Task load
    m = re.search(r"(?:task|job)\s*(?:arrival\s+rate|arrival|rate|per\s+minute|per\s+hour)\s*(?:of\s+)?(\d+)", text)
    if m:
        overrides["task_arrival_rate"] = float(m.group(1))

    # Fleet-size sweep with explicit values: "sweep fleet sizes 6, 8, 10"
    m = re.search(r"(?:sweep|try|compare)\s+(?:fleet\s+)?(?:sizes?|agv\s+counts?)\s*([\d,\s]+)", text)
    if m:
        values = [int(v) for v in re.findall(r"\d+", m.group(1))]
        return {"kind": "sweep", "param": "fleet_size", "values": values}

    if not overrides:
        return None
    return {"kind": "spec", "overrides": overrides}


class AIAssistant:
    def __init__(self, ollama_url: str = "http://172.20.10.215:1234/v1/", model: str = "qwen/qwen2.5-coder-14b") -> None:
        self.ollama_url = ollama_url.rstrip("/")
        self.model = model
        self.chat_history: list[dict] = []
        self.planner = None  # ScenarioPlanner; set by the app when available

    def _is_openai_compatible(self) -> bool:
        url = self.ollama_url.strip().lower()
        return "/v1" in url or "/chat/completions" in url or "/openai" in url

    def _get_chat_endpoint(self) -> str:
        base_url = self.ollama_url.strip().rstrip("/")
        if not base_url:
            return ""
        lower = base_url.lower()
        if "/chat/completions" in lower or "/api/chat" in lower:
            return base_url
        if "/v1" in lower:
            return f"{base_url}/chat/completions"
        return f"{base_url}/api/chat"

    def _get_provider_name(self) -> str:
        return "LM Studio" if self._is_openai_compatible() else "Ollama"

    def _get_request_headers(self) -> dict:
        headers = {"Content-Type": "application/json"}
        if self._is_openai_compatible():
            headers["Authorization"] = "Bearer lm-studio"
        return headers

    def _extract_reply(self, body: dict) -> str:
        if not isinstance(body, dict):
            return "No response from model."

        if "choices" in body:
            choices = body.get("choices") or []
            if choices:
                message = choices[0].get("message", {}) if isinstance(choices[0], dict) else {}
                content = message.get("content") if isinstance(message, dict) else None
                if isinstance(content, str) and content.strip():
                    return content

        message = body.get("message") or {}
        if isinstance(message, dict):
            content = message.get("content")
            if isinstance(content, str) and content.strip():
                return content

        error = body.get("error")
        if isinstance(error, dict):
            return error.get("message") or "No response from model."
        if isinstance(error, str):
            return error
        return "No response from model."

    def _build_fleet_context(self, fleet_state: dict) -> str:
        lines = ["Current fleet state:"]
        for agv in fleet_state.get("agvs", []):
            lines.append(
                f"  {agv['id']}: status={agv['status']}, battery={agv['battery']}%, "
                f"node={agv['current_node']}, destination={agv.get('destination', 'none')}"
            )
        lines.append(f"\nActive tasks: {fleet_state.get('active_tasks', 0)}")
        lines.append(f"Pending tasks: {fleet_state.get('pending_tasks', 0)}")
        lines.append(f"Recent events: {fleet_state.get('recent_events', [])[:5]}")
        return "\n".join(lines)

    async def health(self) -> bool:
        """Cheap reachability check against the local provider."""
        if not self.ollama_url:
            return False
        base = self.ollama_url.strip().rstrip("/")
        probe = "/v1/models" if self._is_openai_compatible() else "/api/tags"
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{base}{probe}", headers=self._get_request_headers())
                return resp.status_code < 500
        except Exception:
            return False

    async def _run_plan_intent(self, intent: dict, message: str) -> str:
        """Execute a planner intent against the what-if engine (never the LLM)."""
        try:
            base = self.planner.baseline_spec()
            base_dict = base.model_dump()

            if intent["kind"] == "sweep":
                values = intent.get("values") or []
                if not values:
                    values = [base.fleet_size, base.fleet_size + 2, base.fleet_size + 4]
                result = await asyncio.to_thread(self.planner.sweep, base_dict, intent["param"], values)
                return self._summarize_sweep(result, intent["param"])

            overrides = dict(intent["overrides"])
            delta = overrides.pop("fleet_size_delta", None)
            if "charging_stations_remove" in overrides:
                remove = set(overrides.pop("charging_stations_remove"))
                overrides["charging_stations"] = [s for s in base_dict["charging_stations"] if s not in remove]
            if "charging_stations_keep" in overrides:
                keep = set(overrides.pop("charging_stations_keep"))
                overrides["charging_stations"] = [s for s in base_dict["charging_stations"] if s in keep]

            data = {**base_dict, **overrides}
            if delta is not None:
                data["fleet_size"] = base.fleet_size + delta
            data["seeds"] = 1
            data["sim_time_cap"] = min(data.get("sim_time_cap", 7200.0), 7200.0)

            spec = ScenarioSpec.model_validate(data)
            result = await asyncio.to_thread(self.planner.run_spec, spec)
            return summarize_result(result)
        except Exception as exc:  # noqa: BLE001
            return f"Planner error: {type(exc).__name__}: {exc}"

    @staticmethod
    def _summarize_sweep(result: dict, param: str) -> str:
        lines = [f"Comparing {param.replace('_', ' ')}:"]
        for row in result["rows"]:
            a = row["aggregated"]
            reason = ",".join(row["termination_reasons"])
            lines.append(
                f"  {row['name']}: {reason} after {row['sim_seconds']}s, "
                f"{a['moves_per_hour']['mean']} moves/hr, completion {a['completion_rate']['mean']}%, "
                f"latency {a['avg_task_latency_s']['mean']}s, utilization {a['utilization_pct']['mean']}%, "
                f"downtime {a['downtime_pct']['mean']}%, cost {a['cost_per_move']['mean']} per move"
            )
        return "\n".join(lines)

    async def chat(self, message: str, fleet_state: dict) -> str:
        if self.planner is not None:
            intent = parse_plan_intent(message)
            if intent is not None:
                return await self._run_plan_intent(intent, message)

        context = self._build_fleet_context(fleet_state)
        system_prompt = (
            "You are HarborFlow's AI overseer assistant for an AGV fleet at a container port. "
            "You help the human overseer monitor and manage the fleet. "
            "Be extremely concise — 1-2 sentences when possible. "
            "Use plain text only: no markdown, no bold, no bullet lists, no arrows, no emoji. "
            "Separate items with simple commas. "
            "Use the fleet data provided to answer questions accurately."
        )

        messages = [
            {"role": "system", "content": system_prompt + "\n\n" + context},
            *self.chat_history[-10:],
            {"role": "user", "content": message},
        ]

        try:
            async with httpx.AsyncClient(timeout=180.0) as client:
                resp = await client.post(
                    self._get_chat_endpoint(),
                    headers=self._get_request_headers(),
                    json={
                        "model": self.model,
                        "messages": messages,
                        "stream": False,
                        "max_tokens": 256,
                        "temperature": 0.2,
                    },
                )
                try:
                    body = resp.json()
                except ValueError:
                    body = {"error": resp.text}
                if resp.status_code == 200:
                    reply = self._extract_reply(body)
                    self.chat_history.append({"role": "user", "content": message})
                    self.chat_history.append({"role": "assistant", "content": reply})
                    return reply
                err_detail = self._extract_reply(body)
                return f"{self._get_provider_name()} API error ({resp.status_code}): {err_detail}"
        except httpx.ConnectError:
            provider_name = self._get_provider_name()
            if provider_name == "LM Studio":
                return "LM Studio is not reachable. Confirm the local server is running and the endpoint URL is correct."
            return "Ollama is not running. Start it with `ollama serve` and ensure the model is pulled."
        except httpx.TimeoutException:
            provider_name = self._get_provider_name()
            if provider_name == "LM Studio":
                return "LM Studio request timed out after 180s — the model may be too large or overloaded."
            return "Ollama request timed out after 180s — the model may be too large or overloaded."
        except httpx.HTTPStatusError as e:
            return f"{self._get_provider_name()} HTTP error: {e.response.status_code} - {e.response.text[:200]}"
        except Exception as e:
            return f"AI assistant error: {type(e).__name__}: {e}"
