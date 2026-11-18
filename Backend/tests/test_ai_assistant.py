"""Assistant files and plant camera: Excel / CSV / Word / PDF are read and analysed (measures, thresholds, linked fields),
answers come from the file, the model receives the file; plant-camera results are saved with advice, filed on the field
as a scouting note (by field id or by the photo's GPS), listed per field, confirmed or rejected; org isolation."""

import io
import json

from openpyxl import Workbook

from app.services import docs_ai, plant_ai
from tests.test_api import FIELD
from tests.test_assistant import CALLS, _claude
from tests.test_whatsapp import _forecast

B = "/api/v1"


def _xlsx() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Soil lab"
    ws.append(["Soil analysis — spring", None, None, None, None])
    ws.append(["Field", "pH", "EC (dS/m)", "Organic matter %", "P (ppm)"])
    ws.append(["Pivot A", 8.6, 5.2, 0.6, 7])
    ws.append(["Pivot A", 8.4, 4.8, 0.7, 9])
    ws.append(["Other farm", 7.1, 1.2, 1.4, 22])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def _docx() -> bytes:
    import docx

    d = docx.Document()
    d.add_paragraph("Scouting report for Pivot A. Whitefly pressure is rising on the eastern side; recommend yellow sticky traps.")
    d.add_paragraph("Yield last season was 6.2 t/ha.")
    t = d.add_table(rows=3, cols=2)
    for i, (a, b) in enumerate([("Field", "NDVI"), ("Pivot A", "0.21"), ("Pivot B", "0.64")]):
        t.cell(i, 0).text, t.cell(i, 1).text = a, b
    out = io.BytesIO()
    d.save(out)
    return out.getvalue()


def _pdf() -> bytes:
    from reportlab.pdfgen import canvas

    b = io.BytesIO()
    c = canvas.Canvas(b)
    c.drawString(72, 750, "Irrigation audit: Pivot A received 42 mm last week; salinity stress observed near the centre.")
    c.save()
    return b.getvalue()


def test_extract_and_analyze_units():
    ex = docs_ai.extract("lab.xlsx", _xlsx())
    t = ex["tables"][0]
    assert t["columns"] == ["Field", "pH", "EC (dS/m)", "Organic matter %", "P (ppm)"] and t["n_rows"] == 3  # title row skipped
    a = docs_ai.analyze(ex, ["Pivot A", "Pivot B"])
    meas = {m["measure"]: m for m in a["measures"]}
    assert set(meas) >= {"ph", "ec", "om", "p"} and meas["ph"]["max"] == 8.6
    flags = {(f["measure"], f["side"]): f for f in a["flags"]}
    assert flags[("ph", "high")]["count"] == 2 and flags[("ph", "high")]["where"] == ["Pivot A"]
    assert flags[("ec", "high")]["count"] == 2 and ("om", "low") in flags and ("p", "low") in flags
    assert a["fields"] == ["Pivot A"] and "Soil pH" in a["summary"] and "alkaline" in a["summary"]
    ar = docs_ai.analyze(ex, ["Pivot A"], "ar")
    assert "قلوية" in ar["summary"] and "حموضة التربة" in ar["summary"]
    csv = docs_ai.extract("y.csv", b"field;yield t/ha\nPivot A;6,5\nPivot B;7.25\n")
    assert csv["tables"][0]["rows"][1] == ["Pivot B", 7.25]
    w = docs_ai.analyze(docs_ai.extract("r.docx", _docx()), ["Pivot A", "Pivot B"])
    assert any("Whitefly" in k for k in w["key_points"]) and set(w["fields"]) == {"Pivot A", "Pivot B"}
    assert any(f["measure"] == "ndvi" and f["where"] == ["Pivot A"] for f in w["flags"])
    p = docs_ai.analyze(docs_ai.extract("a.pdf", _pdf()), ["Pivot A"])
    assert p["pages"] == 1 and p["fields"] == ["Pivot A"] and "42 mm" in " ".join(p["numbers"])
    import pytest

    with pytest.raises(docs_ai.FileError):
        docs_ai.kind_of("virus.exe")
    with pytest.raises(docs_ai.FileError):
        docs_ai.extract("bad.xlsx", b"not a zip")


def test_files_in_chat_builtin_and_model(client, make_account, owner, monkeypatch):
    from app.services import assistant, weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a, other = make_account(), make_account()
    client.post(f"{B}/fields", headers=a.h, json={"name": "Pivot A", "geometry": FIELD, "irrigation": "pivot"})
    r = client.post(f"{B}/assistant/files", headers=a.h, files={"file": ("lab.xlsx", _xlsx(), "application/octet-stream")}, data={"lang": "en"})
    assert r.status_code == 201, r.text
    f = r.json()
    assert f["kind"] == "xlsx" and f["fields"] == ["Pivot A"] and any(x["measure"] == "ec" for x in f["flags"])
    bad = client.post(f"{B}/assistant/files", headers=a.h, files={"file": ("x.exe", b"MZ", "application/octet-stream")})
    assert bad.status_code == 400
    assert [x["id"] for x in client.get(f"{B}/assistant/files", headers=a.h).json()] == [f["id"]]
    # built-in: a question about a measure in the file is answered from the file
    ans = client.post(f"{B}/assistant/chat", headers=a.h, json={"message": "What is the salinity?", "files": [f["id"]]}).json()
    assert ans["source"] == "builtin" and "max 5.2" in ans["answer"] and "lab.xlsx" in ans["answer"]
    gen = client.post(f"{B}/assistant/chat", headers=a.h, json={"message": "Summarise this", "files": [f["id"]]}).json()
    assert "Needs attention" in gen["answer"]
    # another organization can neither use nor download it
    assert client.post(f"{B}/assistant/chat", headers=other.h, json={"message": "x", "files": [f["id"]]}).status_code == 404
    assert client.get(f"{B}/assistant/files/{f['id']}/download", headers=other.h).status_code == 404
    dl = client.get(f"{B}/assistant/files/{f['id']}/download", headers=a.h)
    assert dl.status_code == 200 and dl.content[:2] == b"PK" and "lab.xlsx" in dl.headers["content-disposition"]
    # with a language model: the file goes with the question
    client.put(f"{B}/admin/assistant", headers=owner.h, json={"provider": "anthropic", "secret": "sk-ant-test"})
    monkeypatch.setattr(assistant, "_TRANSPORT", {"transport": httpx_mock()})
    CALLS.clear()
    m = client.post(f"{B}/assistant/chat", headers=a.h, json={"message": "Which field is saline?", "files": [f["id"]]}).json()
    assert m["source"] == "ai"
    sent = "".join(b.get("text", "") for b in CALLS[-1]["body"]["messages"][-1]["content"] if b.get("type") == "text")
    assert '<file name="lab.xlsx"' in sent and "Pivot A,8.6,5.2" in sent and "Soil pH" in sent
    assert client.delete(f"{B}/assistant/files/{f['id']}", headers=a.h).status_code == 204
    assert client.get(f"{B}/assistant/files", headers=a.h).json() == []


def httpx_mock():
    import httpx

    return httpx.MockTransport(_claude)


def test_plant_advice_table_covers_every_class():
    import pathlib

    labels = pathlib.Path(__file__).resolve().parents[2] / "Frontend" / "public" / "models" / "plant-mnv3s.labels.json"
    classes = json.loads(labels.read_text())["classes"] if labels.exists() else list(plant_ai.DISEASES)
    for c in classes:
        adv = plant_ai.advice(c)
        crop, cond = plant_ai.parse_label(c)
        assert adv["kind"] != "unknown", c
        assert adv["en"] and adv["ar"] and crop in plant_ai.CROPS_AR
        if cond != "healthy":
            assert adv["treat"]["en"] and adv["treat"]["ar"] and adv["prevent"]["ar"], c
    assert plant_ai.parse_label("Corn_(maize)___Common_rust_") == ("Corn", "Common rust")
    assert plant_ai.parse_label("Pepper,_bell___healthy") == ("Pepper", "healthy")


def test_plant_detection_saved_on_field(client, make_account, monkeypatch):
    from app.services import weather

    monkeypatch.setattr(weather, "forecast", _forecast)
    a, other = make_account(), make_account()
    fid = client.post(f"{B}/fields", headers=a.h, json={"name": "Greenhouse 1", "geometry": FIELD}).json()["id"]
    lon, lat = FIELD["coordinates"][0][0]
    inside = {"lat": lat + 0.001, "lon": lon + 0.002}
    res = {
        "label": "Tomato___Early_blight",
        "confidence": 0.93,
        "top": [{"label": "Tomato___Early_blight", "p": 0.93}, {"label": "Tomato___Target_Spot", "p": 0.04}],
        "boxes": [{"label": "potted plant", "p": 0.71, "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.6}],
        "model": "plant-mnv3s@1",
        "runtime": "onnxruntime-web",
        **inside,
    }
    jpg = io.BytesIO()
    from PIL import Image

    Image.new("RGB", (32, 32), (40, 160, 60)).save(jpg, "JPEG")
    r = client.post(f"{B}/plant/detections", headers=a.h, data={"result": json.dumps(res)}, files={"image": ("leaf.jpg", jpg.getvalue(), "image/jpeg")})
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["field_id"] == fid and d["field_name"] == "Greenhouse 1"  # found from the photo's position
    assert d["crop"] == "Tomato" and d["condition"] == "Early blight" and d["advice"]["kind"] == "fungal" and d["advice"]["treat"]["ar"]
    assert d["has_image"] and d["note_id"]
    note = client.get(f"{B}/notes/{d['note_id']}", headers=a.h).json()
    assert note["field_id"] == fid and note["category"] == "disease" and "Early blight" in note["text"] and len(note["photos"]) == 1
    assert client.get(f"{B}/plant/detections/{d['id']}/image", headers=a.h).headers["content-type"] == "image/jpeg"
    # healthy, by field id, no photo: a resolved note
    h = client.post(f"{B}/plant/detections", headers=a.h, data={"result": json.dumps({"label": "Tomato___healthy", "confidence": 0.88, "field_id": fid})}).json()
    assert client.get(f"{B}/notes/{h['note_id']}", headers=a.h).json()["status"] == "resolved"
    # outside every field: kept, no note
    far = client.post(f"{B}/plant/detections", headers=a.h, data={"result": json.dumps({"label": "Grape___Black_rot", "confidence": 0.7, "lat": 10.0, "lon": 10.0})}).json()
    assert far["field_id"] is None and far["note_id"] is None
    assert [x["id"] for x in client.get(f"{B}/plant/detections?field_id={fid}", headers=a.h).json()] == [h["id"], d["id"]]
    assert client.patch(f"{B}/plant/detections/{d['id']}", headers=a.h, json={"status": "confirmed"}).json()["status"] == "confirmed"
    assert client.get(f"{B}/plant/field-at?lat={inside['lat']}&lon={inside['lon']}", headers=a.h).json()["field_name"] == "Greenhouse 1"
    assert client.get(f"{B}/plant/advice?label=Tomato___Late_blight", headers=a.h).json()["advice"]["kind"] == "fungal"
    # validation and isolation
    assert client.post(f"{B}/plant/detections", headers=a.h, data={"result": "{bad"}).status_code == 400
    assert client.post(f"{B}/plant/detections", headers=a.h, data={"result": json.dumps({"label": "x", "confidence": 3})}).status_code == 400
    assert client.post(f"{B}/plant/detections", headers=other.h, data={"result": json.dumps({"label": "x", "confidence": 0.5, "field_id": fid})}).status_code == 404
    assert client.get(f"{B}/plant/detections", headers=other.h).json() == []
    assert client.get(f"{B}/plant/detections/{d['id']}/image", headers=other.h).status_code == 404
    # the assistant knows the findings
    ans = client.post(f"{B}/assistant/chat", headers=a.h, json={"message": "Any diseases found by the camera?"}).json()
    assert "Early blight" in ans["answer"] and "Greenhouse 1" in ans["answer"]
    assert client.delete(f"{B}/plant/detections/{far['id']}", headers=a.h).status_code == 204
    assert client.delete(f"{B}/plant/detections/{d['id']}", headers=a.h).status_code == 204  # with its field note
    assert client.get(f"{B}/notes/{d['note_id']}", headers=a.h).status_code == 404
