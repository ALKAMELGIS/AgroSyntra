"""One call to a language model with tools, for either provider the platform supports.

The Advisor keeps its conversation in one shape (Anthropic's: user/assistant messages whose content is text or blocks:
text, image, tool_use, tool_result) and calls ``turn``; for Gemini the shape is translated both ways here. A Gemini
reply's own content is kept on the assistant message (``_gemini``) and sent back unchanged on the next turn, because
Gemini 3 models refuse a conversation whose function calls lost their thought signatures.
"""

from __future__ import annotations

import json
import time

import httpx

PROVIDERS = ("anthropic", "gemini", "openai")
LABEL = {"anthropic": "Claude", "gemini": "Gemini", "openai": "OpenAI"}
DEFAULT_MODEL = {"anthropic": "claude-sonnet-5-5", "gemini": "gemini-flash-lite-latest", "openai": "gpt-5-mini"}
OPENAI_URL = "https://api.openai.com/v1"
ANTHROPIC_URL = "https://api.anthropic.com/v1"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta"
# the JSON-schema keys Gemini's function declarations accept (it rejects others, such as "default")
_GEMINI_SCHEMA_KEYS = {"type", "description", "properties", "required", "items", "enum", "minItems", "maxItems", "format", "nullable", "minimum", "maximum"}


class LLMError(RuntimeError):
    pass


def turn(cli: httpx.Client, provider: str, key: str, model: str, system: str, tools: list[dict], messages: list[dict], max_tokens: int = 1500, timeout: float | None = None) -> dict:
    """One model turn. Returns {"stop": "tool_use" | "end", "content": [blocks in the Advisor's shape]}; the content
    goes back into ``messages`` as the assistant's message (with its provider's raw reply where one is needed).
    ``timeout``: seconds this call may take (the rest of the Advisor's time budget)."""
    to = httpx.Timeout(max(1.0, timeout), connect=min(5.0, max(1.0, timeout))) if timeout is not None else httpx.USE_CLIENT_DEFAULT
    if provider == "gemini":
        return _gemini_turn(cli, key, model, system, tools, messages, max_tokens, to)
    if provider == "openai":
        return _openai_turn(cli, key, model, system, tools, messages, max_tokens, to)
    r = cli.post(
        f"{ANTHROPIC_URL}/messages",
        headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
        json={"model": model, "max_tokens": max_tokens, "system": system, "tools": tools, "messages": _plain(messages)},
        timeout=to,
    )
    if r.status_code >= 400:
        raise LLMError(f"AI service error {r.status_code}")
    body = r.json()
    blocks = body.get("content") or []
    return {"stop": "tool_use" if body.get("stop_reason") == "tool_use" else "end", "content": blocks}


def _plain(messages: list[dict]) -> list[dict]:
    """The messages without our private keys (Anthropic rejects unknown fields)."""
    return [{"role": m["role"], "content": m["content"]} for m in messages]


# ------------------------------------------------------------------ Gemini


def gemini_schema(s: dict) -> dict:
    out = {k: v for k, v in s.items() if k in _GEMINI_SCHEMA_KEYS}
    if "properties" in out:
        out["properties"] = {k: gemini_schema(v) for k, v in out["properties"].items()}
    if "items" in out:
        out["items"] = gemini_schema(out["items"])
    if isinstance(out.get("type"), str):
        out["type"] = out["type"].upper()
    return out


def gemini_tools(tools: list[dict]) -> list[dict]:
    decl = []
    for t in tools:
        d = {"name": t["name"], "description": t.get("description", "")}
        params = gemini_schema(t.get("input_schema") or {})
        if params.get("properties"):
            d["parameters"] = params
        decl.append(d)
    return [{"functionDeclarations": decl}]


def gemini_contents(messages: list[dict]) -> list[dict]:
    """The conversation in Gemini's shape. Tool results are matched to their calls by id (Gemini answers by name)."""
    names: dict[str, str] = {}
    out: list[dict] = []
    for m in messages:
        if m.get("_gemini"):  # Gemini's own reply, untouched (thought signatures included)
            out.append(m["_gemini"])
            for b in m["content"] if isinstance(m["content"], list) else []:
                if b.get("type") == "tool_use":
                    names[b["id"]] = b["name"]
            continue
        role = "model" if m["role"] == "assistant" else "user"
        content = m["content"]
        if isinstance(content, str):
            out.append({"role": role, "parts": [{"text": content}]})
            continue
        parts: list[dict] = []
        for b in content:
            t = b.get("type")
            if t == "text" and b.get("text"):
                parts.append({"text": b["text"]})
            elif t == "image":
                src = b.get("source") or {}
                parts.append({"inlineData": {"mimeType": src.get("media_type"), "data": src.get("data")}})
            elif t == "tool_use":
                names[b["id"]] = b["name"]
                parts.append({"functionCall": {"name": b["name"], "args": b.get("input") or {}}})
            elif t == "tool_result":
                raw = b.get("content")
                try:
                    res = json.loads(raw) if isinstance(raw, str) else raw
                except ValueError:
                    res = raw
                if not isinstance(res, dict):
                    res = {"result": res}
                if b.get("is_error"):
                    res = {"error": raw}
                fr = {"name": names.get(b.get("tool_use_id"), b.get("tool_use_id")), "response": res}
                if not str(b.get("tool_use_id", "")).startswith("g:"):
                    fr["id"] = b.get("tool_use_id")
                parts.append({"functionResponse": fr})
        if parts:
            out.append({"role": role, "parts": parts})
    return out


# models that refused a thinking setting: asked again without it, and not sent it again
_NO_THINKING_CFG: set[str] = set()


def _gemini_turn(cli: httpx.Client, key: str, model: str, system: str, tools: list[dict], messages: list[dict], max_tokens: int, to=httpx.USE_CLIENT_DEFAULT) -> dict:
    gen: dict = {"maxOutputTokens": max(max_tokens, 2048), "temperature": 0.3}
    # speed: the numbers come from the tools, the model only has to pick and phrase them, so no long reasoning
    if model not in _NO_THINKING_CFG:
        gen["thinkingConfig"] = {"thinkingLevel": "low"} if model.startswith("gemini-3") else {"thinkingBudget": 0}
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": gemini_contents(messages),
        "tools": gemini_tools(tools),
        "toolConfig": {"functionCallingConfig": {"mode": "AUTO"}},
        "generationConfig": gen,
    }
    url = f"{GEMINI_URL}/models/{model}:generateContent"
    headers = {"x-goog-api-key": key, "content-type": "application/json"}
    r = cli.post(url, headers=headers, json=body, timeout=to)
    if r.status_code == 404 and model == DEFAULT_MODEL["gemini"]:  # a key without the Lite model: the regular Flash
        model = "gemini-flash-latest"
        url = f"{GEMINI_URL}/models/{model}:generateContent"
        r = cli.post(url, headers=headers, json=body, timeout=to)
    if r.status_code == 400 and "thinking" in r.text.lower() and "thinkingConfig" in gen:
        _NO_THINKING_CFG.add(model)
        gen.pop("thinkingConfig")
        r = cli.post(url, headers=headers, json=body, timeout=to)
    if r.status_code >= 400:
        raise LLMError(f"AI service error {r.status_code}")
    cands = r.json().get("candidates") or []
    if not cands or not (cands[0].get("content") or {}).get("parts"):
        raise LLMError("Empty answer")
    raw = cands[0]["content"]
    raw.setdefault("role", "model")
    blocks: list[dict] = []
    for i, p in enumerate(raw["parts"]):
        if p.get("functionCall"):
            fc = p["functionCall"]
            blocks.append({"type": "tool_use", "id": fc.get("id") or f"g:{time.time_ns()}:{i}", "name": fc.get("name", ""), "input": fc.get("args") or {}})
        elif p.get("text") and not p.get("thought"):
            blocks.append({"type": "text", "text": p["text"]})
    stop = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end"
    return {"stop": stop, "content": blocks, "_gemini": raw}


# ------------------------------------------------------------------ OpenAI (Chat Completions with function tools)


def openai_messages(system: str, messages: list[dict]) -> list[dict]:
    """The Advisor's conversation in OpenAI's shape: tool results become "tool" messages, tool calls go on the
    assistant message, images become data URLs."""
    out: list[dict] = [{"role": "system", "content": system}]
    for m in messages:
        c = m["content"]
        if isinstance(c, str):
            out.append({"role": m["role"], "content": c})
            continue
        if m["role"] == "assistant":
            text = "".join(b.get("text", "") for b in c if b.get("type") == "text")
            calls = [{"id": b["id"], "type": "function", "function": {"name": b["name"], "arguments": json.dumps(b.get("input") or {})}} for b in c if b.get("type") == "tool_use"]
            msg: dict = {"role": "assistant", "content": text or None}
            if calls:
                msg["tool_calls"] = calls
            out.append(msg)
            continue
        parts: list[dict] = []
        for b in c:
            t = b.get("type")
            if t == "tool_result":
                res = b.get("content")
                if isinstance(res, list):
                    res = "".join(x.get("text", "") for x in res if isinstance(x, dict))
                out.append({"role": "tool", "tool_call_id": b.get("tool_use_id", ""), "content": res if isinstance(res, str) else json.dumps(res)})
            elif t == "text":
                parts.append({"type": "text", "text": b.get("text", "")})
            elif t == "image" and (b.get("source") or {}).get("type") == "base64":
                src = b["source"]
                parts.append({"type": "image_url", "image_url": {"url": f"data:{src.get('media_type', 'image/jpeg')};base64,{src.get('data', '')}"}})
        if parts:
            out.append({"role": "user", "content": parts})
    return out


# models that refused a reasoning setting: asked again without it, and not sent it again
_NO_REASONING_CFG: set[str] = set()


def _openai_turn(cli: httpx.Client, key: str, model: str, system: str, tools: list[dict], messages: list[dict], max_tokens: int, to=httpx.USE_CLIENT_DEFAULT) -> dict:
    body: dict = {
        "model": model,
        "messages": openai_messages(system, messages),
        "max_completion_tokens": max(max_tokens, 2048),
    }
    if tools:
        body["tools"] = [{"type": "function", "function": {"name": t["name"], "description": t.get("description", ""), "parameters": t.get("input_schema") or {"type": "object", "properties": {}}}} for t in tools]
    # speed, as for Gemini: the numbers come from the tools, the model only picks and phrases them
    if model.startswith(("gpt-5", "o")) and model not in _NO_REASONING_CFG:
        body["reasoning_effort"] = "minimal" if model.startswith("gpt-5") else "low"
    headers = {"authorization": f"Bearer {key}", "content-type": "application/json"}
    r = cli.post(f"{OPENAI_URL}/chat/completions", headers=headers, json=body, timeout=to)
    if r.status_code == 400 and "reasoning" in r.text.lower() and "reasoning_effort" in body:
        _NO_REASONING_CFG.add(model)
        body.pop("reasoning_effort")
        r = cli.post(f"{OPENAI_URL}/chat/completions", headers=headers, json=body, timeout=to)
    if r.status_code >= 400:
        raise LLMError(f"AI service error {r.status_code}")
    choices = r.json().get("choices") or []
    if not choices:
        raise LLMError("Empty answer")
    msg = choices[0].get("message") or {}
    blocks: list[dict] = []
    if msg.get("content"):
        blocks.append({"type": "text", "text": msg["content"]})
    for tc in msg.get("tool_calls") or []:
        fn = tc.get("function") or {}
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except ValueError:
            args = {}
        blocks.append({"type": "tool_use", "id": tc.get("id") or f"o:{time.time_ns()}", "name": fn.get("name", ""), "input": args})
    if not blocks:
        raise LLMError("Empty answer")
    stop = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end"
    return {"stop": stop, "content": blocks}


# ------------------------------------------------------------------ the admin's key check


def list_models(provider: str, key: str, transport: dict | None = None) -> dict:
    """Checks a key and lists the models it can use for the Advisor (text generation with tools)."""
    t0 = time.monotonic()
    with httpx.Client(timeout=20, **(transport or {})) as cli:
        if provider == "gemini":
            r = cli.get(f"{GEMINI_URL}/models", params={"pageSize": 200}, headers={"x-goog-api-key": key})
            if r.status_code >= 400:
                raise LLMError(_why(r))
            models = [
                m["name"].removeprefix("models/")
                for m in r.json().get("models", [])
                if "generateContent" in (m.get("supportedGenerationMethods") or []) and not any(w in m["name"] for w in ("embedding", "tts", "image", "aqa", "imagen", "veo", "live", "audio"))
            ]
        elif provider == "openai":
            r = cli.get(f"{OPENAI_URL}/models", headers={"authorization": f"Bearer {key}"})
            if r.status_code >= 400:
                raise LLMError(_why(r))
            skip = ("embedding", "tts", "whisper", "dall-e", "image", "audio", "realtime", "transcribe", "moderation", "search")
            models = sorted(m["id"] for m in r.json().get("data", []) if m["id"].startswith(("gpt-", "o")) and not any(w in m["id"] for w in skip))
        else:
            r = cli.get(f"{ANTHROPIC_URL}/models", params={"limit": 100}, headers={"x-api-key": key, "anthropic-version": "2023-06-01"})
            if r.status_code >= 400:
                raise LLMError(_why(r))
            models = [m["id"] for m in r.json().get("data", [])]
    return {"ok": True, "ms": round((time.monotonic() - t0) * 1000), "models": models}


def _why(r: httpx.Response) -> str:
    if r.status_code in (400, 401, 403):
        return "The key was refused: check that it is right and that the API is enabled for its project"
    if r.status_code == 429:
        return "The key works but its quota is used up for now"
    return f"The AI service answered {r.status_code}"
