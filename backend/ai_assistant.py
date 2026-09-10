"""AI Overseer Assistant — OpenRouter API integration for chat."""

from __future__ import annotations

import asyncio
import json
import os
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
    "use ",
    "run ",
)

# A bare "use/run N AGVs" or a numeric sweep range is an explicit, unambiguous
# fleet-reconfiguration request even though it has no other planning keyword.
_NUMERIC_FLEET = re.compile(r"\b(\d+)\s*(?:agvs?|vehicles|trucks)\b")


def parse_plan_intent(message: str) -> Optional[dict]:
    """Return a planner intent ({kind, overrides|param|values}) or None if the
    message is not a planner question."""
    text = message.lower().strip()
    # A bare "use/run N AGVs" (or a numeric vehicle mention as a question) is an
    # explicit, unambiguous fleet-reconfiguration request.
    numeric_fleet = bool(_NUMERIC_FLEET.search(text))
    # "what if…" / "simulate…" are planner requests, not status questions — keep
    # them eligible even though they start with "what" or "do".
    if re.match(r"^(?:what\s+if|what\s+would|what\s+happens|what\s+happened)\b", text):
        pass
    # Don't hijack plain questions (status queries, debugging). We intentionally
    # only reject them when they are clearly informational, not planning phrased
    # as a question.
    elif text.endswith("?") and not numeric_fleet:
        return None
    elif not numeric_fleet and re.match(r"^(which|how|why|where|when|is|are|do|does|can|show|what\b)\b", text) and not any(
        k in text for k in ("what if", "simulate", "scenario", "compare")
    ):
        return None
    if not any(k in text for k in PLAN_KEYWORDS) and not numeric_fleet:
        return None

    overrides: dict = {}

    # Fleet size: "add 3 more AGVs" / "simulate adding 4 vehicles" (delta) or "use 8 AGVs" (absolute)
    m = re.search(r"(?:add|adding|adds|additional|more)\s+(\d+)\s*(?:more\s+)?(?:agv|agvs|vehicles|trucks)", text)
    if m:
        overrides["fleet_size_delta"] = max(0, min(int(m.group(1)), 99))
    else:
        m = re.search(r"(?:^|with|use|run|simulate|reduce|increase|change|bring|raise|lower|set|scale)\D{0,20}(\d+)\s*(?:agv|agvs|vehicles|trucks)\b", text)
        if m:
            overrides["fleet_size"] = max(1, min(int(m.group(1)), 100))
        elif re.search(r"(?:add|adding|adds|additional|more)\s+(?:more\s+)?(?:agv|agvs|vehicles|trucks)", text):
            return {"kind": "sweep", "param": "fleet_size", "values": []}

    # Fleet multipliers: "double/twice/triple the fleet" or "halve/half/trim/reduce/cut the fleet"
    mul = None
    if re.search(r"\b(?:double|twice|duplicate|2x)\b", text):
        mul = 2.0
    elif re.search(r"\btriple|3x\b", text):
        mul = 3.0
    elif re.search(r"\b(?:halve|half|reduce|reduce by half|cut(?: in half)?|downscale)\b", text):
        mul = 0.5
    if mul is not None and "fleet_size" not in overrides and re.search(r"(?:fleet|agvs?|vehicles|trucks|fleet size)", text):
        overrides["fleet_size_multiplier"] = mul

    # Sweep a numeric range ("sweep fleet size from 6 to 12", "try 8, 10, 12 AGVs")
    if not overrides:
        m = re.search(r"(?:sweep|try|test|scan|vary|compare)\s+(?:the\s+)?(?:number\s+of\s+)?(agvs?|vehicles|trucks|fleet|fleet\s+size).{0,20}?(?:from\s+)?(\d+)\s*(?:to|-)\s*(\d+)", text)
        if m:
            lo, hi = int(m.group(2)), int(m.group(3))
            raw = list(range(min(lo, hi), max(lo, hi) + 1, 1 if max(lo, hi) - min(lo, hi) + 1 <= 8 else 2))
            return {
                "kind": "sweep",
                "param": "fleet_size",
                "values": raw,
            }

    # Battery threshold (require a planning keyword to avoid matching status questions)
    m = re.search(r"batter(?:y|ies).{0,20}?(?:below|under|threshold)\D{0,10}(\d+)", text)
    if not m:
        m = re.search(r"(\d+)\s*%\s*.{0,10}batter", text)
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
    elif "prolog" in text:
        overrides["assignment_policy"] = "prolog"

    # Charge rate (require "rate" explicitly to avoid matching station numbers)
    m = re.search(r"(?:charge|charging|recharge)\s+rate\s*(?:of\s+)?(\d+)", text)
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


# ---------------------------------------------------------------------------
# LLM tool definitions (OpenAI-style function calling)
# ---------------------------------------------------------------------------
# The LLM is the primary planner-intent parser: it turns free-form questions
# ("what if I double the fleet and lower the charge threshold?") into typed
# tool calls. The regex parser above remains the offline / degraded fallback.
# `run_what_if` executes against the what-if planner (never the LLM); the other
# tools ground answers in live simulation state.

_TOOL_DEFS = [
    {
        "type": "function",
        "function": {
            "name": "get_kpis",
            "description": (
                "Return the current live-simulation KPIs: tasks created/completed, "
                "completion rate, moves per hour, task latency (avg/p50/p95), utilization, "
                "charging and downtime percentages, disabled/rescue counts, charging sessions, "
                "queue depth, and fleet/energy/cost-per-move."
            ),
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_fleet_status",
            "description": (
                "Return a fleet status summary: total AGVs and cranes, counts by status "
                "(en_route/charging/idle/disabled/maintenance), average battery, AGVs below the "
                "charge threshold, free charging stations, and active/pending task counts."
            ),
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_anomalies",
            "description": (
                "Return recent warning/critical events: low battery, stuck AGVs, reroute "
                "thrashing, congestion, disabled vehicles awaiting rescue."
            ),
            "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_events",
            "description": "Search the simulation event log for matching events (an AGV id, a task id, or a topic).",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "Case-insensitive substring to search for."}},
                "required": ["query"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_scenario_result",
            "description": (
                "Return the latest stored result for a what-if scenario by its id (a short hex "
                "string like 'ab12cd34'). The id comes from get_scenario_list via the search tool "
                "or the Simulation page."
            ),
            "parameters": {
                "type": "object",
                "properties": {"scenario_id": {"type": "string"}},
                "required": ["scenario_id"],
                "additionalProperties": False,
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_what_if",
            "description": (
                "Run the what-if simulation planner. Provide absolute 'overrides' for any "
                "ScenarioSpec field and/or relative 'deltas' from the current live configuration, "
                "and/or a 'sweep' of one parameter across values. Returns a summary of the run "
                "(termination, moves/hr, completion, latency, utilization, downtime, cost)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "overrides": {
                        "type": "object",
                        "description": "Absolute values applied on top of the live baseline.",
                        "properties": {
                            "fleet_size": {"type": "integer", "minimum": 1, "maximum": 100},
                            "crane_count": {"type": "integer", "minimum": 0, "maximum": 50},
                            "battery_threshold": {"type": "number", "minimum": 0, "maximum": 100},
                            "charge_rate": {"type": "number", "minimum": 0.1, "maximum": 50},
                            "battery_drain_rate": {"type": "number", "minimum": 0.01, "maximum": 5},
                            "agv_speed": {"type": "number", "minimum": 0.5, "maximum": 8},
                            "algorithm": {"type": "string", "enum": ["astar", "dijkstra"]},
                            "assignment_policy": {
                                "type": "string",
                                "enum": ["first_idle", "nearest", "highest_battery", "round_robin", "prolog"],
                            },
                            "congestion_sensitivity": {"type": "number", "minimum": 0, "maximum": 1},
                            "reservation_margin_s": {"type": "number", "minimum": 0, "maximum": 60},
                            "charging_stations": {
                                "type": "array",
                                "items": {"type": "string", "enum": ["Charge-1", "Charge-2", "Charge-3", "Charge-4"]},
                            },
                            "closed_edges": {
                                "type": "array",
                                "items": {
                                    "type": "array",
                                    "items": {"type": "string"},
                                    "minItems": 2,
                                    "maxItems": 2,
                                },
                            },
                            "task_mode": {"type": "string", "enum": ["list", "arrival"]},
                            "task_arrival_rate": {"type": "number", "minimum": 0, "maximum": 30},
                            "task_count": {"type": "integer", "minimum": 1, "maximum": 500},
                            "sim_time_cap": {"type": "number", "minimum": 60, "maximum": 7200},
                            "seeds": {"type": "integer", "minimum": 1, "maximum": 3},
                        },
                        "additionalProperties": False,
                    },
                    "deltas": {
                        "type": "object",
                        "description": "Relative numeric changes applied to the live baseline (e.g. fleet_size +4, task_arrival_rate +0.5).",
                        "properties": {
                            "fleet_size": {"type": "number"},
                            "crane_count": {"type": "number"},
                            "battery_threshold": {"type": "number"},
                            "charge_rate": {"type": "number"},
                            "battery_drain_rate": {"type": "number"},
                            "agv_speed": {"type": "number"},
                            "task_arrival_rate": {"type": "number"},
                        },
                        "additionalProperties": False,
                    },
                    "sweep": {
                        "type": "object",
                        "description": "Sweep one parameter across values (e.g. {param: 'fleet_size', values: [6, 8, 10]}).",
                        "properties": {
                            "param": {
                                "type": "string",
                                "enum": ["fleet_size", "crane_count", "battery_threshold", "charge_rate", "battery_drain_rate", "agv_speed", "task_arrival_rate", "task_count"],
                            },
                            "values": {"type": "array", "items": {"type": "number"}},
                        },
                        "required": ["param", "values"],
                        "additionalProperties": False,
                    },
                },
                "additionalProperties": False,
            },
        },
    },
]


def _extract_tool_calls(body: dict) -> list[tuple[str, str]]:
    """Normalize OpenAI- and Anthropic-style tool calls into (name, arguments-json)."""
    calls: list[tuple[str, str]] = []
    if not isinstance(body, dict):
        return calls
    choices = body.get("choices") or []
    for choice in choices:
        if not isinstance(choice, dict):
            continue
        message = choice.get("message") or {}
        if not isinstance(message, dict):
            continue
        for tc in message.get("tool_calls") or []:
            if not isinstance(tc, dict):
                continue
            fn = tc.get("function") or {}
            if not isinstance(fn, dict):
                continue
            name = fn.get("name", "")
            arguments = fn.get("arguments", "{}")
            if isinstance(arguments, (dict, list)):
                arguments = json.dumps(arguments)
            if name:
                calls.append((name, arguments))
    message = body.get("message") or {}
    if isinstance(message, dict):
        content = message.get("content")
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get("type") == "tool_use":
                    name = part.get("name", "")
                    if name:
                        calls.append((name, json.dumps(part.get("input", {}))))
    return calls


def _env_key(name: str) -> str:
    """Env value for a provider key, treating unfilled ".env" placeholders
    ("REPLACE_WITH_YOUR_…") as unset so provider stubs can coexist safely."""
    value = (os.environ.get(name) or "").strip()
    return "" if value.upper().startswith("REPLACE_WITH") else value


class AIAssistant:
    def __init__(
        self,
        base_url: str = "",
        model: str = "",
    ) -> None:
        # Provider is any OpenAI-compatible endpoint, configured via env:
        #   AI_API_KEY / GROQ_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY /
        #   OPENAI_API_KEY  (first real one wins; free tiers outrank OpenAI)
        #   AI_BASE_URL  (optional; defaults to the provider's well-known endpoint)
        #   AI_MODEL     (optional; defaults to a sensible model for the endpoint)
        has_generic = bool(_env_key("AI_API_KEY"))
        has_groq = bool(_env_key("GROQ_API_KEY"))
        has_gemini = bool(_env_key("GEMINI_API_KEY"))
        has_openrouter = bool(_env_key("OPENROUTER_API_KEY"))
        has_openai = bool(_env_key("OPENAI_API_KEY"))

        self.api_key = (
            _env_key("AI_API_KEY")
            or _env_key("GROQ_API_KEY")
            or _env_key("GEMINI_API_KEY")
            or _env_key("OPENROUTER_API_KEY")
            or _env_key("OPENAI_API_KEY")
        )

        self.base_url = (base_url or os.environ.get("AI_BASE_URL") or "").rstrip("/")
        if not self.base_url:
            # No explicit endpoint: infer one to match the key actually in use.
            if has_groq and not has_generic:
                self.base_url = "https://api.groq.com/openai/v1"
            elif has_gemini and not (has_generic or has_groq):
                self.base_url = "https://generativelanguage.googleapis.com/v1beta/openai"
            elif has_openrouter and not (has_generic or has_groq or has_gemini):
                self.base_url = "https://openrouter.ai/api/v1"
            else:
                self.base_url = "https://api.openai.com/v1"

        self.model = (
            model
            or os.environ.get("AI_MODEL")
            or (
                "deepseek/deepseek-chat"
                if "openrouter" in self.base_url
                else "openai/gpt-oss-120b"
                if "groq.com" in self.base_url
                else "gemini-2.5-flash"
                if "generativelanguage" in self.base_url
                else "gpt-4o-mini"
            )
        )
        self.chat_history: list[dict] = []
        self.planner = None  # ScenarioPlanner; set by the app when available
        self._http_client: httpx.AsyncClient | None = None

    async def _get_http_client(self) -> httpx.AsyncClient:
        """Lazily create a shared httpx client (reuses connections)."""
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(timeout=120.0)
        return self._http_client

    def _get_chat_endpoint(self) -> str:
        return f"{self.base_url}/chat/completions"

    def _get_provider_name(self) -> str:
        host = (self.base_url or "").split("://", 1)[-1].split("/", 1)[0].lower()
        if "openrouter" in host:
            return "OpenRouter"
        if "groq.com" in host:
            return "Groq"
        if "googleapis" in host:
            return "Gemini"
        if host == "api.openai.com" or host.startswith("api.openai.com:"):
            return "OpenAI"
        if host.startswith(("localhost", "127.", "0.0.0.0", "192.168.", "10.")):
            return "Local model"
        return "AI provider"

    def _provider_configured(self) -> bool:
        """True when an LLM round-trip is likely to succeed. Hosted cloud
        providers (OpenAI/Groq/Gemini/OpenRouter) require an API key; any other
        endpoint is assumed to be a local OpenAI-compatible server that needs
        no key."""
        if not self.base_url:
            return False
        host = self.base_url.split("://", 1)[-1].split("/", 1)[0].lower()
        hosted = (
            "openrouter" in host
            or "groq.com" in host
            or "googleapis" in host
            or "api.openai.com" in host
        )
        if hosted:
            return bool(self.api_key)
        return True

    def _get_request_headers(self) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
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
        """Cheap reachability check against the configured endpoint."""
        if not self.base_url:
            return False
        try:
            client = await self._get_http_client()
            resp = await client.get(
                f"{self.base_url}/models",
                headers=self._get_request_headers(),
                timeout=5.0,
            )
            # Some OpenAI-compatible endpoints (local servers, some proxies) do
            # not implement GET /models but still serve chat completions.
            if resp.status_code == 200:
                return True
            if resp.status_code in (404, 405):
                # Endpoint reachable but no /models route — probe the chat
                # endpoint with the shortest possible request instead.
                probe = await client.post(
                    self._get_chat_endpoint(),
                    headers=self._get_request_headers(),
                    json={
                        "model": self.model,
                        "messages": [{"role": "user", "content": "ping"}],
                        "max_tokens": 1,
                        "stream": False,
                    },
                    timeout=5.0,
                )
                return probe.status_code == 200
            return False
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
            multiplier = overrides.pop("fleet_size_multiplier", None)
            if "charging_stations_remove" in overrides:
                remove = set(overrides.pop("charging_stations_remove"))
                overrides["charging_stations"] = [s for s in base_dict["charging_stations"] if s not in remove]
            if "charging_stations_keep" in overrides:
                keep = set(overrides.pop("charging_stations_keep"))
                overrides["charging_stations"] = [s for s in base_dict["charging_stations"] if s in keep]

            data = {**base_dict, **overrides}
            if multiplier is not None:
                data["fleet_size"] = max(1, min(round(base.fleet_size * multiplier), 100))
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

    # ------------------------------------------------------------------
    # Tool-backed chat (primary path when an LLM provider is configured)
    # ------------------------------------------------------------------

    def _remember(self, message: str, reply: str) -> None:
        self.chat_history.append({"role": "user", "content": message})
        self.chat_history.append({"role": "assistant", "content": reply})
        del self.chat_history[:-40]  # keep at most 40 messages (20 exchanges)

    async def _call_model(self, messages: list[dict]) -> Optional[dict]:
        """POST a chat request with tool definitions.

        Retries a few times on transient 429 (token) / 5xx rate-limits and
        connection errors, so a busy free-tier provider can't silently kill a
        tool round. Returns the JSON body on success, or None on a persistent
        failure so callers can degrade to the offline planner path.
        """
        client = await self._get_http_client()
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "max_tokens": 1024,
            "temperature": 0.2,
            "tools": _TOOL_DEFS,
        }
        last_exc = None
        for attempt in range(3):
            try:
                resp = await client.post(
                    self._get_chat_endpoint(),
                    headers=self._get_request_headers(),
                    json=payload,
                )
            except (httpx.ConnectError, httpx.TimeoutException) as exc:
                last_exc = exc
                await asyncio.sleep(0.5 * (attempt + 1))
                continue
            if resp.status_code == 200:
                try:
                    return resp.json()
                except ValueError:
                    return None
            if resp.status_code in (429, 500, 502, 503, 504):
                # Rate-limited / transient server error — back off and retry.
                await asyncio.sleep(0.8 * (attempt + 1))
                continue
            # 4xx (e.g. 400 invalid request) is not transient — never retry.
            return None
        print(f"AI provider request failed after retries: {last_exc or 'provider error'}", flush=True)
        return None

    async def _chat_with_tools(self, message: str, fleet_state: dict) -> Optional[str]:
        """LLM-with-tools loop: the model inspects live state and/or runs the
        what-if planner, then answers from the tool results. Returns None when
        the provider rejects the request, so callers can fall back."""
        system_prompt = (
            "You are HarborFlow's AI overseer assistant for an AGV fleet at a container port. "
            "You help the human overseer monitor and manage the fleet. "
            "You have tools that inspect the live simulation and run the what-if planner. "
            "Use them to answer accurately: call get_fleet_status, get_kpis, get_anomalies or "
            "search_events when asked about fleet state, and use run_what_if for hypothetical / "
            "planning questions instead of guessing. "
            "Be extremely concise — 1-2 sentences when possible. "
            "Use plain text only: no markdown, no bold, no bullet lists, no arrows, no emoji. "
            "Separate items with simple commas."
        )
        context = self._build_fleet_context(fleet_state)
        messages = [
            {"role": "system", "content": system_prompt + "\n\n" + context},
            *self.chat_history[-10:],
            {"role": "user", "content": message},
        ]

        for _round in range(3):
            body = await self._call_model(messages)
            if not isinstance(body, dict):
                return None

            calls = _extract_tool_calls(body)
            if not calls:
                reply = self._extract_reply(body)
                if reply and reply != "No response from model.":
                    self._remember(message, reply)
                return reply

            results = await asyncio.gather(
                *[self._run_tool(name, args) for name, args in calls]
            )
            assistant_calls: list[dict] = []
            tool_messages: list[dict] = []
            for i, ((name, args), result_text) in enumerate(zip(calls, results)):
                tid = f"call_{_round}_{i}"
                assistant_calls.append({
                    "id": tid,
                    "type": "function",
                    "function": {"name": name, "arguments": args},
                })
                tool_messages.append({
                    "role": "tool",
                    "tool_call_id": tid,
                    "content": result_text,
                })
            messages.append({"role": "assistant", "content": None, "tool_calls": assistant_calls})
            messages.extend(tool_messages)

        return "I couldn't finish answering — try rephrasing your question."

    # ------------------------------------------------------------------
    # Tool execution (grounding: live state + what-if planner)
    # ------------------------------------------------------------------

    async def _run_tool(self, name: str, arguments: str) -> str:
        args: dict = {}
        try:
            args = json.loads(arguments or "{}")
        except (ValueError, TypeError):
            args = {}

        if name == "run_what_if":
            return await self._run_what_if(args)

        live = self.planner.live if self.planner is not None else None
        if live is None or getattr(live, "fleet", None) is None:
            return "The live simulation is not available."

        if name == "get_kpis":
            return json.dumps(live.kpis(), default=str)

        if name == "get_fleet_status":
            return json.dumps(self._fleet_status(live), default=str)

        if name == "get_anomalies":
            recent = [
                e for e in list(live.event_log)[-200:]
                if e.get("severity") in ("warning", "critical")
            ]
            return json.dumps(recent[-20:], default=str)

        if name == "search_events":
            query = str(args.get("query", "")).lower()
            matches = [
                e for e in live.event_log
                if query in (e.get("message") or "").lower()
            ]
            return json.dumps(matches[-15:], default=str)

        if name == "get_scenario_result":
            sid = str(args.get("scenario_id", ""))
            result = self.planner.get_result(sid) if self.planner is not None else None
            if result is None:
                return f"No result found for scenario {sid}."
            return json.dumps(
                {k: result.get(k) for k in ("name", "aggregated", "timeline", "engine_version") if k in result},
                default=str,
            )

        return f"Unknown tool: {name}"

    def _fleet_status(self, live) -> dict:
        state = live.get_fleet_state()
        agvs = state.get("agvs", [])
        real = [a for a in agvs if not a.get("is_crane")]

        def count(status: str) -> int:
            return sum(1 for a in real if a["status"] == status)

        return {
            "total_agvs": len(real),
            "cranes": len([a for a in agvs if a.get("is_crane")]),
            "en_route": count("en_route"),
            "charging": count("charging"),
            "idle": count("idle"),
            "disabled": count("disabled"),
            "maintenance": count("maintenance"),
            "avg_battery": round(sum(a["battery"] for a in real) / max(len(real), 1), 1),
            "low_battery_agvs": [
                {"id": a["id"], "battery": a["battery"]}
                for a in real if a["battery"] < live.fleet.charge_return_threshold
            ],
            "free_charging_stations": live.fleet.free_charging_stations(),
            "active_tasks": state.get("active_tasks", 0),
            "pending_tasks": state.get("pending_tasks", 0),
        }

    async def _run_what_if(self, args: dict) -> str:
        if self.planner is None:
            return "The what-if planner is not available."
        try:
            base = self.planner.baseline_spec()
            base_dict = base.model_dump()

            overrides = dict(args.get("overrides") or {})
            deltas = dict(args.get("deltas") or {})
            data = {**base_dict, **overrides}
            for key, delta in deltas.items():
                if key in data and isinstance(delta, (int, float)):
                    data[key] = data[key] + delta

            sweep = args.get("sweep") or {}
            if sweep:
                param = sweep.get("param", "")
                values = [v for v in (sweep.get("values") or []) if isinstance(v, (int, float))]
                if param in ScenarioSpec.model_fields and values:
                    result = await asyncio.to_thread(self.planner.sweep, data, param, values)
                    return self._summarize_sweep(result, param)
                return "Sweep needs a known parameter and numeric values."

            # Keep planner answers fast: a couple of seeds, a bounded time cap.
            data["seeds"] = min(int(data.get("seeds", 1)), 3)
            data["sim_time_cap"] = min(float(data.get("sim_time_cap", 7200.0)), 7200.0)

            spec = ScenarioSpec.model_validate(data)
            result = await asyncio.to_thread(self.planner.run_spec, spec)
            return summarize_result(result)
        except Exception as exc:  # noqa: BLE001
            return f"Planner error: {type(exc).__name__}: {exc}"

    async def _plain_chat(self, message: str, fleet_state: dict) -> str:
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
            client = await self._get_http_client()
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
                timeout=180.0,
            )
            try:
                body = resp.json()
            except ValueError:
                body = {"error": resp.text}
            if resp.status_code == 200:
                reply = self._extract_reply(body)
                if reply and reply != "No response from model.":
                    self._remember(message, reply)
                return reply
            raw_text = resp.text[:500]
            err_detail = self._extract_reply(body)
            if not err_detail or err_detail == "No response from model.":
                err_detail = raw_text or f"HTTP {resp.status_code}"
            return f"{self._get_provider_name()} error ({resp.status_code}): {err_detail}"
        except httpx.ConnectError:
            return f"{self._get_provider_name()} is not reachable. Confirm your API key and network connection."
        except httpx.TimeoutException:
            return f"{self._get_provider_name()} request timed out after 180s — check your network or try a smaller request."
        except Exception as e:
            return f"AI assistant error: {type(e).__name__}: {e}"

    async def chat(self, message: str, fleet_state: dict) -> str:
        """Primary path: LLM tool-calling parses planner intent and grounds
        answers in live state. Falls back to the offline regex intent parser,
        then to a plain LLM chat."""
        if not message or not message.strip():
            return "Ask me anything about the fleet — status, KPIs, anomalies, or what-if scenarios."

        if self.planner is not None and self._provider_configured():
            try:
                reply = await self._chat_with_tools(message, fleet_state)
                if reply:
                    return reply
            except Exception:
                pass  # fall through to the offline paths below

        if self.planner is not None:
            intent = parse_plan_intent(message)
            if intent is not None:
                return await self._run_plan_intent(intent, message)

        return await self._plain_chat(message, fleet_state)
