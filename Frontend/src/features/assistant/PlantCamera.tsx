import { ArrowLeft, Camera, Check, CircleAlert, Cpu, ImageUp, Leaf, Loader2, MapPin, RefreshCw, ScanLine, ShieldAlert, SwitchCamera, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Button, useToast } from "@/design-system/components";
import { api, type FieldT } from "@/lib/api";
import { errorMessage, useApi } from "@/lib/hooks";
import { currentLang } from "@/lib/i18n";
import { classify, detect, loadClassifier, loadDetector, manifest, parseLabel, type Box, type Manifest, type Pred } from "./plantModel";
import "./camera.css";

type Advice = {
  kind: string; cause?: string; en: string; ar: string; crop_ar: string;
  treat: { en: string[]; ar: string[] }; prevent: { en: string[]; ar: string[] }; safety?: { en: string; ar: string } | null;
};
type Det = { id: string; label: string; crop: string; condition: string; confidence: number; field_name: string | null; status: string; taken_at: string; advice: Advice };

const COND_AR: Record<string, string> = {
  "healthy": "سليم", "Apple scab": "جرب التفاح", "Black rot": "العفن الأسود", "Cedar apple rust": "صدأ التفاح", "Powdery mildew": "البياض الدقيقي",
  "Cercospora leaf spot Gray leaf spot": "تبقع الأوراق الرمادي", "Common rust": "الصدأ الشائع", "Northern Leaf Blight": "لفحة الأوراق الشمالية",
  "Esca (Black Measles)": "الإسكا", "Leaf blight (Isariopsis Leaf Spot)": "تبقع الأوراق", "Haunglongbing (Citrus greening)": "اخضرار الحمضيات",
  "Bacterial spot": "التبقع البكتيري", "Early blight": "اللفحة المبكرة", "Late blight": "اللفحة المتأخرة", "Leaf scorch": "احتراق الأوراق",
  "Leaf Mold": "عفن الأوراق", "Septoria leaf spot": "تبقع سبتوريا", "Spider mites Two-spotted spider mite": "العنكبوت الأحمر",
  "Target Spot": "التبقع الهدفي", "Tomato Yellow Leaf Curl Virus": "فيروس تجعد واصفرار الأوراق", "Tomato mosaic virus": "فيروس الموزاييك",
};
const CROP_AR: Record<string, string> = { Apple: "تفاح", Blueberry: "توت أزرق", Cherry: "كرز", Corn: "ذرة", Grape: "عنب", Orange: "برتقال", Peach: "خوخ",
  Pepper: "فلفل", Potato: "بطاطس", Raspberry: "توت العليق", Soybean: "فول الصويا", Squash: "كوسا", Strawberry: "فراولة", Tomato: "طماطم" };
const OBJ_AR: Record<string, string> = { "potted plant": "نبات", person: "شخص", bird: "طائر", cat: "قطة", dog: "كلب", cow: "بقرة", sheep: "خروف", horse: "حصان",
  truck: "شاحنة", car: "سيارة", apple: "تفاح", orange: "برتقال", banana: "موز", broccoli: "بروكلي", carrot: "جزر", bottle: "زجاجة", "cell phone": "هاتف" };

const FARM_OBJECTS = new Set(["potted plant", "person", "bird", "cat", "dog", "horse", "sheep", "cow", "truck", "car", "apple", "orange", "banana"]);

function name(label: string, ar: boolean) {
  const { crop, condition } = parseLabel(label);
  return ar ? { crop: CROP_AR[crop] ?? crop, condition: COND_AR[condition] ?? condition } : { crop, condition };
}

/** Plant camera: photograph or upload a leaf → on-device diagnosis (CPU, offline) → advice → saved on the field. */
export default function PlantCamera() {
  const ar = currentLang() === "ar";
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const fields = useApi<FieldT[]>("/fields", []);
  const history = useApi<Det[]>("/plant/detections?limit=8", []);
  const [man, setMan] = useState<Manifest | null>(null);
  const [ready, setReady] = useState<"loading" | "ready" | "error">("loading");
  const [mode, setMode] = useState<"camera" | "photo">(() => (loc.state as { image?: string } | null)?.image ? "photo" : "camera");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [camErr, setCamErr] = useState("");
  const [live, setLive] = useState(true);
  const [objects, setObjects] = useState(false);
  const [top, setTop] = useState<Pred[]>([]);
  const [ood, setOod] = useState(0);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [ms, setMs] = useState<{ c?: number; d?: number }>({});
  const [still, setStill] = useState<string | null>((loc.state as { image?: string } | null)?.image ?? null);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [fieldId, setFieldId] = useState("");
  const [pos, setPos] = useState<{ lat: number; lon: number } | null>(null);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const busy = useRef(false);

  // models: load once, kept by the browser (and the service worker) for offline use
  useEffect(() => {
    let off = false;
    manifest().then((m) => { if (!off) setMan(m); }).catch(() => undefined);
    Promise.all([loadClassifier(), loadDetector()]).then(() => { if (!off) setReady("ready"); }).catch(() => { if (!off) setReady("error"); });
    return () => { off = true; };
  }, []);

  // camera
  const stop = useCallback(() => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; }, []);
  useEffect(() => {
    if (mode !== "camera" || still) { stop(); return; }
    let off = false;
    setCamErr("");
    if (!navigator.mediaDevices?.getUserMedia) { setCamErr(ar ? "هذا المتصفح لا يتيح الكاميرا. ارفع صورة بدلاً من ذلك." : "This browser has no camera access. Upload a photo instead."); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => { if (off) { s.getTracks().forEach((t) => t.stop()); return; } stream.current = s; if (video.current) { video.current.srcObject = s; void video.current.play(); } })
      .catch((e) => setCamErr(e?.name === "NotAllowedError" ? (ar ? "لم يُسمح باستخدام الكاميرا. اسمح بها من إعدادات المتصفح أو ارفع صورة." : "Camera permission was denied. Allow it in the browser settings, or upload a photo.")
        : (ar ? "لا توجد كاميرا متاحة. ارفع صورة بدلاً من ذلك." : "No camera available. Upload a photo instead.")));
    return () => { off = true; stop(); };
  }, [mode, facing, still, stop, ar]);

  // GPS → the field the photo belongs to
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((p) => {
      const at = { lat: p.coords.latitude, lon: p.coords.longitude };
      setPos(at);
      api<{ field_id: string | null }>(`/plant/field-at?lat=${at.lat}&lon=${at.lon}`).then((r) => { if (r.field_id) setFieldId((f) => f || r.field_id!); }).catch(() => undefined);
    }, () => undefined, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  }, []);

  const run = useCallback(async (src: HTMLVideoElement | HTMLImageElement) => {
    if (busy.current || ready !== "ready") return;
    busy.current = true;
    try {
      const c = await classify(src);
      setTop(c.top);
      setOod(c.ood);
      let d: { boxes: Box[]; ms?: number } = { boxes: [] };
      if (objects) d = await detect(src);
      setBoxes(d.boxes);
      setMs({ c: Math.round(c.ms), d: d.ms ? Math.round(d.ms) : undefined });
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      busy.current = false;
    }
  }, [ready, objects, toast]);

  // live: about two readings a second, paused when the tab is hidden
  useEffect(() => {
    if (mode !== "camera" || still || !live || ready !== "ready") return;
    let t = 0;
    const tick = () => {
      const v = video.current;
      if (v && v.readyState >= 2 && document.visibilityState === "visible") void run(v);
      t = window.setTimeout(tick, 450);
    };
    tick();
    return () => window.clearTimeout(t);
  }, [mode, still, live, ready, run]);

  // a still photo: analyse once
  useEffect(() => { if (still && ready === "ready" && img.current?.complete) void run(img.current); }, [still, ready, run]);

  const best = top[0];
  useEffect(() => {
    setAdvice(null);
    setSaved(null);
    if (!best) return;
    let off = false;
    api<{ advice: Advice }>(`/plant/advice?label=${encodeURIComponent(best.label)}`).then((r) => { if (!off) setAdvice(r.advice); }).catch(() => undefined);
    return () => { off = true; };
  }, [best?.label]); // eslint-disable-line react-hooks/exhaustive-deps

  const capture = () => {
    const v = video.current;
    if (!v || v.readyState < 2) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    setStill(c.toDataURL("image/jpeg", 0.9));
  };
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/^image\//.test(f.type)) { toast(ar ? "اختر صورة (JPEG أو PNG أو WebP)" : "Choose a photo (JPEG, PNG or WebP)", true); return; }
    const r = new FileReader();
    r.onload = () => { setTop([]); setBoxes([]); setMode("photo"); setStill(String(r.result)); };
    r.readAsDataURL(f);
  };
  const retake = () => { setStill(null); setTop([]); setOod(0); setBoxes([]); setSaved(null); };

  const save = async () => {
    if (!best || !still) return;
    setSaving(true);
    try {
      const blob = await (await fetch(still)).blob();
      const jpeg = blob.type === "image/jpeg" ? blob : await toJpeg(still);
      const form = new FormData();
      form.append("result", JSON.stringify({ label: best.label, confidence: best.p, top: top.slice(0, 5), boxes, model: `${man?.classifier.id ?? "plant"}@${man?.classifier.version ?? "?"}`,
        runtime: "onnxruntime-web (wasm, CPU)", field_id: fieldId || undefined, lat: pos?.lat, lon: pos?.lon, notes, taken_at: new Date().toISOString() }));
      form.append("image", jpeg, "leaf.jpg");
      const r = await api<Det & { field_name: string | null }>("/plant/detections", { method: "POST", form });
      setSaved(r.id);
      void history.reload();
      toast(r.field_name ? (ar ? `حُفظ في ${r.field_name}` : `Saved to ${r.field_name}`) : (ar ? "حُفظ" : "Saved"));
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setSaving(false);
    }
  };

  const unknown = !!best && ood >= 1;
  const level = !best ? "" : unknown ? "low" : best.p >= 0.8 ? "high" : best.p >= 0.5 ? "mid" : "low";
  const levelText = { high: ar ? "ثقة عالية" : "High confidence", mid: ar ? "ثقة متوسطة" : "Medium confidence", low: ar ? "غير مؤكد" : "Uncertain" }[level as "high"] ?? "";
  const nm = best ? name(best.label, ar) : null;
  const healthy = best ? parseLabel(best.label).healthy : false;
  // a general (COCO) detector: only the classes that make sense on a farm, and only when it is sure
  const plantBoxes = useMemo(() => boxes.filter((b) => FARM_OBJECTS.has(b.label) && b.p >= 0.5), [boxes]);
  const acc = man?.classifier.metrics?.test_accuracy;

  return (
    <div className="pc">
      <div className="pc-top">
        <button type="button" className="pc-back" onClick={() => nav("/assistant")}><ArrowLeft size={15} /> Assistant</button>
        <h1 className="pc-title"><ScanLine size={22} /> Plant camera</h1>
        <span className="pc-run" data-no-i18n title={ar ? "يعمل على جهازك بالمعالج المركزي، دون إنترنت ودون خدمات ذكاء اصطناعي سحابية" : "Runs on this device's CPU — no internet, no cloud AI"}>
          <Cpu size={14} /> {ar ? "على جهازك · CPU" : "On this device · CPU"}{ms.c != null && ` · ${ms.c}${ms.d != null ? ` + ${ms.d}` : ""} ms`}
        </span>
      </div>
      <div className="pc-grid">
        <section className="pc-view">
          <div className="pc-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={mode === "camera"} className={mode === "camera" ? "on" : ""} onClick={() => { setMode("camera"); retake(); }}><Camera size={15} /> Camera</button>
            <button type="button" role="tab" aria-selected={mode === "photo"} className={mode === "photo" ? "on" : ""} onClick={() => setMode("photo")}><ImageUp size={15} /> Photo</button>
          </div>
          <div className="pc-stage">
            {still ? (
              <img ref={img} src={still} alt="" onLoad={() => void run(img.current!)} />
            ) : mode === "camera" ? (
              camErr ? <div className="pc-empty"><CircleAlert size={26} /><p>{camErr}</p></div> : <video ref={video} playsInline muted />
            ) : (
              <label className="pc-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
                <ImageUp size={30} /><b>Choose or drop a leaf photo</b><span>JPEG, PNG or WebP · one leaf, in daylight, filling the frame</span>
                <input type="file" accept="image/*" capture="environment" onChange={(e) => pick(e.target.files?.[0])} hidden />
              </label>
            )}
            {(still || (mode === "camera" && !camErr)) && <span className="pc-guide" aria-hidden />}
            {objects && plantBoxes.map((b, i) => (
              <span key={i} className={`pc-box ${b.label === "potted plant" ? "is-plant" : ""}`} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}>
                <em data-no-i18n>{ar ? OBJ_AR[b.label] ?? b.label : b.label} {Math.round(b.p * 100)}%</em>
              </span>
            ))}
            {ready === "loading" && <div className="pc-loading"><Loader2 size={18} className="spin" /> {ar ? "تحميل النماذج على جهازك (مرة واحدة)…" : "Loading the models on this device (once)…"}</div>}
          </div>
          <div className="pc-controls">
            {mode === "camera" && !still && !camErr && <>
              <label className="pc-toggle"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Live diagnosis</label>
              <button type="button" className="pc-shutter" onClick={capture} disabled={ready !== "ready"} aria-label="Take photo" title="Take photo"><span /></button>
              <button type="button" className="pc-round" onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))} aria-label="Switch camera" title="Switch camera"><SwitchCamera size={18} /></button>
            </>}
            {still && <Button icon={<RefreshCw size={15} />} onClick={retake}>{mode === "camera" ? "Retake" : "Another photo"}</Button>}
            <label className="pc-toggle" title="YOLOX-Nano, general objects (COCO): plants, people, animals, vehicles"><input type="checkbox" checked={objects} onChange={(e) => setObjects(e.target.checked)} /> Show objects in view</label>
          </div>
        </section>

        <aside className="pc-panel">
          {ready === "error" && <div className="pc-note pc-note--warn"><ShieldAlert size={16} /><span>The plant models could not be loaded. Check the connection once, then they work offline.</span></div>}
          {!best ? (
            <div className="pc-wait">
              <Leaf size={26} />
              <b>{mode === "camera" ? "Point the camera at one leaf" : "Add a leaf photo"}</b>
              <p>Hold the leaf inside the frame, in daylight, close enough to see the spots. The diagnosis appears here.</p>
            </div>
          ) : (
            <div className={`pc-result pc-result--${healthy ? "ok" : level}`} data-no-i18n>
              {level === "low" ? <>
                <small>{ar ? "غير متأكد" : "Not sure"}</small>
                <h2>{unknown ? (ar ? "ليست ورقة معروفة للنموذج" : "Not a leaf the model knows") : ar ? `أقرب احتمال: ${nm!.crop} · ${nm!.condition}` : `Best guess: ${nm!.crop} · ${nm!.condition}`}</h2>
              </> : <>
                <small>{nm!.crop}</small>
                <h2>{nm!.condition}</h2>
              </>}
              {!unknown && <>
                <div className="pc-conf"><span style={{ width: `${Math.round(best.p * 100)}%` }} /></div>
                <p className="pc-conf-l"><b>{Math.round(best.p * 100)}%</b> · {levelText}</p>
              </>}
              {level === "low" && <p className="pc-hint">{unknown
                ? (ar ? "لا تشبه هذه الصورة أوراق المحاصيل التي يعرفها النموذج (14 محصولاً). صوّر ورقة واحدة من هذه المحاصيل عن قرب." : "This does not look like a leaf of the 14 crops the model knows. Photograph one leaf of these crops, close up.")
                : (ar ? "غير مؤكد: اقترب من ورقة واحدة، في ضوء النهار، وأعد المحاولة." : "Not sure: move closer to a single leaf, in daylight, and try again.")}</p>}
              {top.length > 1 && !unknown && (
                <ul className="pc-alts">
                  {top.slice(1, 4).map((t) => { const n = name(t.label, ar); return (
                    <li key={t.label}><span>{n.crop} · {n.condition}</span><i><em style={{ width: `${Math.max(2, t.p * 100)}%` }} /></i><b>{Math.round(t.p * 100)}%</b></li>
                  ); })}
                </ul>
              )}
            </div>
          )}

          {best && advice && level !== "low" && (
            <div className="pc-advice" data-no-i18n>
              <p className="pc-adv-sum">{ar ? advice.ar : advice.en}</p>
              {advice.cause && !healthy && <p className="pc-cause">{ar ? "المسبب: " : "Cause: "}<i>{advice.cause}</i></p>}
              {advice.treat[ar ? "ar" : "en"].length > 0 && <><h4>{ar ? "العلاج" : "Treatment"}</h4><ul>{advice.treat[ar ? "ar" : "en"].map((t) => <li key={t}>{t}</li>)}</ul></>}
              {advice.prevent[ar ? "ar" : "en"].length > 0 && <><h4>{ar ? "الوقاية" : "Prevention"}</h4><ul>{advice.prevent[ar ? "ar" : "en"].map((t) => <li key={t}>{t}</li>)}</ul></>}
              {advice.safety && <p className="pc-safety"><ShieldAlert size={14} /> {ar ? advice.safety.ar : advice.safety.en}</p>}
            </div>
          )}
          {best && !advice && !navigator.onLine && <p className="pc-note">{ar ? "العلاج والوقاية يظهران عند الاتصال بالإنترنت." : "Treatment and prevention appear when you are online."}</p>}

          {best && still && level !== "low" && (
            <div className="pc-save">
              <label className="pc-lab"><MapPin size={14} /> Field</label>
              <select className="select" value={fieldId} onChange={(e) => setFieldId(e.target.value)} aria-label="Field">
                <option value="">{pos ? "Not in a field (keep the GPS position)" : "No field"}</option>
                {(fields.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" aria-label="Notes" maxLength={2000} />
              <Button variant="primary" icon={saved ? <Check size={15} /> : undefined} loading={saving} disabled={!!saved} onClick={() => void save()}>
                {saved ? "Saved to the field record" : "Save diagnosis"}
              </Button>
              <p className="subtle pc-small">The photo, the result and the advice are kept with the field; a scouting note appears on the map.</p>
            </div>
          )}
          {best && !still && mode === "camera" && level !== "low" && <Button variant="primary" icon={<Camera size={15} />} onClick={capture}>Take photo to save</Button>}

          {plantBoxes.length > 0 && (
            <div className="pc-objs" data-no-i18n>
              <h4>{ar ? "في الصورة" : "In view"}</h4>
              <div>{plantBoxes.slice(0, 8).map((b, i) => <span key={i}>{ar ? OBJ_AR[b.label] ?? b.label : b.label} {Math.round(b.p * 100)}%</span>)}</div>
            </div>
          )}

          <details className="pc-about">
            <summary>About the models</summary>
            <p data-no-i18n>{ar
              ? `التشخيص: MobileNetV3-Small مدرَّب على صور أوراق PlantVillage (14 محصولاً، 38 فئة)${acc ? `، دقته ${Math.round(acc * 1000) / 10}% على أوراق اختبار لم يرها` : ""}. الكشف: YOLOX-Nano (أجسام COCO). يعملان على المعالج المركزي لجهازك دون إنترنت. صور الحقل الحقيقية أصعب من صور المختبر، لذا تحقق في الحقل؛ أمراض النخيل والآفات المحلية تحتاج تدريباً إضافياً بصور من المنطقة.`
              : `Diagnosis: MobileNetV3-Small trained on PlantVillage leaf photos (14 crops, 38 classes)${acc ? `, ${Math.round(acc * 1000) / 10}% accurate on test leaves it never saw` : ""}. Detection: YOLOX-Nano (COCO objects). Both run on this device's CPU, offline. Real field photos are harder than lab photos, so confirm in the field; date palm diseases and local pests need more training with photos from the region.`}</p>
          </details>

          {(history.data?.length ?? 0) > 0 && (
            <div className="pc-hist">
              <h4>Recent diagnoses</h4>
              {history.data!.map((d) => { const n = name(d.label, ar); return (
                <div key={d.id} className="pc-hrow" data-no-i18n>
                  <span className={`pc-dot ${d.condition.toLowerCase() === "healthy" ? "ok" : ""}`} />
                  <span className="pc-htxt"><b>{n.crop} · {n.condition}</b><small>{d.field_name ?? (ar ? "بدون حقل" : "No field")} · {new Date(d.taken_at).toLocaleDateString(ar ? "ar" : undefined)} · {Math.round(d.confidence * 100)}%</small></span>
                  {d.status === "confirmed" && <Check size={14} className="pc-ok" />}
                  <button type="button" className="pc-del" aria-label={ar ? `حذف التشخيص ${n.condition}` : `Delete diagnosis ${n.condition}`} title={ar ? "حذف التشخيص وملاحظته في الحقل" : "Delete the diagnosis and its field note"}
                    onClick={() => void api(`/plant/detections/${d.id}`, { method: "DELETE" }).then(() => { if (saved === d.id) setSaved(null); void history.reload(); }).catch((e) => toast(errorMessage(e), true))}><Trash2 size={14} /></button>
                </div>
              ); })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

async function toJpeg(dataUrl: string): Promise<Blob> {
  const im = new Image();
  im.src = dataUrl;
  await im.decode();
  const c = document.createElement("canvas");
  const s = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
  c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
  c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode the photo"))), "image/jpeg", 0.88));
}
