"""AI Overseer Assistant — local OpenAI-compatible model integration for chat and proactive alerts."""

from __future__ import annotations

import json
import time
from typing import Optional

import httpx


class AIAssistant:
    def __init__(self, ollama_url: str = "http://172.20.10.14:1234/v1/", model: str = "qwen/qwen2.5-coder-14b") -> None:
        self.ollama_url = ollama_url.rstrip("/")
        self.model = model
        self.chat_history: list[dict] = []
        self.last_alert_check: float = 0.0

    def _is_openai_compatible(self) -> bool:
        url = self.ollama_url.strip().lower()
        return "/v1" in url or "/chat/completions" in url or "/openai" in url

    def _get_chat_endpoint(self) -> str:
        base_url = self.ollama_url.strip().rstrip("/")
        if not base_url:
            return ""

        lower = base_url.lower()
        if lower.endswith("/chat/completions") or lower.endswith("/api/chat"):
            return base_url
        if "/chat/completions" in lower:
            return base_url
        if "/api/chat" in lower:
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

    async def chat(self, message: str, fleet_state: dict) -> str:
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
                return "LM Studio request timed out after 30s — the model may be too large or overloaded."
            return "Ollama request timed out after 30s — the model may be too large or overloaded."
        except httpx.HTTPStatusError as e:
            return f"{self._get_provider_name()} HTTP error: {e.response.status_code} - {e.response.text[:200]}"
        except Exception as e:
            return f"AI assistant error: {type(e).__name__}: {e}"

    async def generate_alerts(self, fleet_state: dict, anomalies: list[dict]) -> list[dict]:
        """Generate human-readable alert descriptions from rule-detected anomalies."""
        if not anomalies:
            return []

        anomaly_text = "\n".join(
            f"- [{a['severity']}] {a['type']}: {a['message']}" for a in anomalies
        )
        prompt = (
            f"Given these fleet anomalies detected by rule-based monitoring:\n{anomaly_text}\n\n"
            "For each anomaly, provide a brief, clear alert message suitable for a port operator dashboard. "
            "Keep each under 20 words. Return as a JSON array of objects with 'message' and 'severity' keys."
        )

        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(
                    self._get_chat_endpoint(),
                    headers=self._get_request_headers(),
                    json={
                        "model": self.model,
                        "messages": [
                            {"role": "system", "content": "You are a fleet monitoring assistant. Return only valid JSON."},
                            {"role": "user", "content": prompt},
                        ],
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
                    content = self._extract_reply(body)
                    try:
                        parsed = json.loads(content)
                        if isinstance(parsed, list):
                            return parsed
                    except json.JSONDecodeError:
                        pass
                else:
                    err = self._extract_reply(body)
                    return [{"message": f"Alert generation error: {err}", "severity": "info"}]
        except httpx.ConnectError:
            return [{"message": "AI provider offline — alerts use rule-based only", "severity": "info"}]
        except Exception:
            pass

        return [{"message": a["message"], "severity": a["severity"]} for a in anomalies]
