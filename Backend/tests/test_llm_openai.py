"""OpenAI as the Advisor's model: the conversation (tool calls, tool results, images) in OpenAI's shape and the reply
back in the Advisor's, with the speed setting dropped for a model that refuses it."""

import json

import httpx

from app.services import llm


def test_messages_shape():
    msgs = [
        {"role": "user", "content": [{"type": "text", "text": "How is Pivot 1?"}, {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAA"}}]},
        {"role": "assistant", "content": [{"type": "text", "text": "Looking"}, {"type": "tool_use", "id": "c1", "name": "field", "input": {"name": "Pivot 1"}}]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "c1", "content": [{"type": "text", "text": "NDVI 0.77"}]}]},
    ]
    out = llm.openai_messages("sys", msgs)
    assert out[0] == {"role": "system", "content": "sys"}
    assert out[1]["content"][1]["image_url"]["url"] == "data:image/png;base64,AAA"
    assert out[2]["tool_calls"][0]["function"] == {"name": "field", "arguments": json.dumps({"name": "Pivot 1"})}
    assert out[3] == {"role": "tool", "tool_call_id": "c1", "content": "NDVI 0.77"}


def test_turn_and_reasoning_retry():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content)
        seen.append(body)
        if "reasoning_effort" in body:
            return httpx.Response(400, text="Unsupported parameter: 'reasoning_effort'")
        assert req.headers["authorization"] == "Bearer k"
        assert body["tools"][0]["function"]["name"] == "field"
        return httpx.Response(200, json={"choices": [{"message": {"content": None, "tool_calls": [{"id": "t1", "type": "function", "function": {"name": "field", "arguments": "{\"name\": \"Pivot 1\"}"}}]}}]})

    with httpx.Client(transport=httpx.MockTransport(handler)) as cli:
        r = llm.turn(cli, "openai", "k", "gpt-5-mini-test", "sys", [{"name": "field", "description": "d", "input_schema": {"type": "object", "properties": {}}}], [{"role": "user", "content": "hi"}])
    assert r == {"stop": "tool_use", "content": [{"type": "tool_use", "id": "t1", "name": "field", "input": {"name": "Pivot 1"}}]}
    assert len(seen) == 2 and "reasoning_effort" not in seen[1]
