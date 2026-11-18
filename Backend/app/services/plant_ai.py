"""Plant detection: what the on-device models can name, and what to do about it.

The models run on the user's device, on the CPU (MobileNetV3 for classification, YOLOX-Nano for detection; ONNX Runtime
in the browser and desktop, LiteRT on Android and iOS). No image is sent to a cloud AI service. The server only receives
the result the device produced, keeps it with the photo, attaches agronomic advice from the table below and files the
finding on the field (a scouting note), so it shows up with the field's records and its history over time.

The classes are those of the bundled baseline model (PlantVillage: 14 crops, 26 diseases + healthy leaves). Advice is
general guidance: product choice and doses must follow the label and local regulations (UAE: MOCCAE).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from shapely.geometry import Point
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Field, Note, PlantDetection
from app.services import geo

LABEL_SAFETY = {
    "en": "Use only products registered for this crop; follow the label and local regulations (MOCCAE).",
    "ar": "استخدم فقط المبيدات المسجلة لهذا المحصول، واتبع الملصق والأنظمة المحلية (وزارة التغير المناخي والبيئة).",
}

CROPS_AR = {
    "Apple": "تفاح",
    "Blueberry": "توت أزرق",
    "Cherry": "كرز",
    "Corn": "ذرة",
    "Grape": "عنب",
    "Orange": "برتقال",
    "Peach": "خوخ",
    "Pepper": "فلفل",
    "Potato": "بطاطس",
    "Raspberry": "توت العليق",
    "Soybean": "فول الصويا",
    "Squash": "كوسا",
    "Strawberry": "فراولة",
    "Tomato": "طماطم",
}

# kind: fungal | bacterial | viral | pest | disorder | healthy
_FUNGAL_SPOT_T = (
    ["Remove and destroy badly affected leaves", "Apply a registered fungicide at the first signs and repeat as the label allows"],
    ["أزل الأوراق المصابة بشدة وأتلفها", "استخدم مبيداً فطرياً مسجلاً عند أول الأعراض وكرر حسب الملصق"],
)
_FUNGAL_SPOT_P = (
    ["Avoid overhead irrigation and wet foliage; water early in the day", "Space and prune for air flow; rotate crops and clear residues"],
    ["تجنب الري بالرش وبلل الأوراق؛ اسقِ في الصباح الباكر", "باعد بين النباتات وقلّم لتحسين التهوية؛ دوّر المحاصيل وأزل البقايا"],
)
_BACT_T = (
    ["Remove infected leaves and fruit; disinfect tools", "Copper-based bactericides can slow spread when applied early (follow the label)"],
    ["أزل الأوراق والثمار المصابة وعقّم الأدوات", "المركبات النحاسية تبطئ الانتشار عند استخدامها مبكراً (اتبع الملصق)"],
)
_BACT_P = (
    ["Use certified disease-free seed and transplants", "Avoid working in wet plants and overhead irrigation; rotate 2–3 years"],
    ["استخدم بذوراً وشتلات معتمدة خالية من المرض", "تجنب العمل بين النباتات المبللة والري بالرش؛ دوّر المحاصيل 2–3 سنوات"],
)
_HEALTHY = {
    "kind": "healthy",
    "en": "No disease visible on this leaf.",
    "ar": "لا تظهر أعراض مرض على هذه الورقة.",
    "treat": ([], []),
    "prevent": (["Keep monitoring weekly, especially after humid weather", "Keep irrigation and nutrition balanced"], ["استمر في الفحص أسبوعياً خاصة بعد الطقس الرطب", "حافظ على توازن الري والتسميد"]),
}

DISEASES: dict[str, dict] = {
    "Apple___Apple_scab": {
        "kind": "fungal",
        "cause": "Venturia inaequalis",
        "en": "Apple scab: olive to dark spots on leaves and fruit.",
        "ar": "جرب التفاح: بقع زيتونية إلى داكنة على الأوراق والثمار.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Rake and destroy fallen leaves in autumn", "Prefer scab-resistant varieties"], ["اجمع الأوراق المتساقطة وأتلفها في الخريف", "فضّل الأصناف المقاومة للجرب"]),
    },
    "Apple___Black_rot": {
        "kind": "fungal",
        "cause": "Botryosphaeria obtusa",
        "en": "Black rot: purple-edged leaf spots, rotting fruit and cankers.",
        "ar": "العفن الأسود: بقع ذات حواف أرجوانية وتعفن الثمار وتقرحات.",
        "treat": (["Prune out cankers and mummified fruit", _FUNGAL_SPOT_T[0][1]], ["قلّم التقرحات والثمار المحنطة", _FUNGAL_SPOT_T[1][1]]),
        "prevent": _FUNGAL_SPOT_P,
    },
    "Apple___Cedar_apple_rust": {
        "kind": "fungal",
        "cause": "Gymnosporangium juniperi-virginianae",
        "en": "Cedar apple rust: bright orange-yellow leaf spots.",
        "ar": "صدأ التفاح: بقع برتقالية صفراء زاهية على الأوراق.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Remove nearby juniper hosts where possible", "Plant resistant varieties"], ["أزل نباتات العرعر القريبة إن أمكن", "ازرع أصنافاً مقاومة"]),
    },
    "Cherry_(including_sour)___Powdery_mildew": {
        "kind": "fungal",
        "cause": "Podosphaera clandestina",
        "en": "Powdery mildew: white powdery growth on leaves.",
        "ar": "البياض الدقيقي: نمو أبيض كالمسحوق على الأوراق.",
        "treat": (["Apply sulfur or another registered fungicide", "Prune for light and air"], ["استخدم الكبريت أو مبيداً فطرياً مسجلاً", "قلّم لإدخال الضوء والهواء"]),
        "prevent": _FUNGAL_SPOT_P,
    },
    "Corn_(maize)___Cercospora_leaf_spot Gray_leaf_spot": {
        "kind": "fungal",
        "cause": "Cercospora zeae-maydis",
        "en": "Gray leaf spot: long rectangular grey lesions between veins.",
        "ar": "تبقع الأوراق الرمادي: آفات رمادية مستطيلة بين العروق.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Rotate away from maize and bury residues", "Use tolerant hybrids"], ["دوّر بعيداً عن الذرة وادفن البقايا", "استخدم هجناً متحملة"]),
    },
    "Corn_(maize)___Common_rust_": {
        "kind": "fungal",
        "cause": "Puccinia sorghi",
        "en": "Common rust: brick-red pustules on both leaf sides.",
        "ar": "الصدأ الشائع: بثرات حمراء طوبية على سطحي الورقة.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Plant resistant hybrids", "Sow early to escape peak infection"], ["ازرع هجناً مقاومة", "ازرع مبكراً لتفادي ذروة الإصابة"]),
    },
    "Corn_(maize)___Northern_Leaf_Blight": {
        "kind": "fungal",
        "cause": "Exserohilum turcicum",
        "en": "Northern leaf blight: long cigar-shaped grey-green lesions.",
        "ar": "لفحة الأوراق الشمالية: آفات طويلة رمادية مخضرة بشكل السيجار.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Rotate crops and manage residues", "Use resistant hybrids"], ["دوّر المحاصيل وأدِر البقايا", "استخدم هجناً مقاومة"]),
    },
    "Grape___Black_rot": {
        "kind": "fungal",
        "cause": "Guignardia bidwellii",
        "en": "Black rot: brown leaf spots and shrivelled black berries.",
        "ar": "العفن الأسود: بقع بنية على الأوراق وحبات سوداء منكمشة.",
        "treat": (["Remove mummified berries", _FUNGAL_SPOT_T[0][1]], ["أزل الحبات المحنطة", _FUNGAL_SPOT_T[1][1]]),
        "prevent": _FUNGAL_SPOT_P,
    },
    "Grape___Esca_(Black_Measles)": {
        "kind": "fungal",
        "cause": "trunk-disease fungi (Phaeomoniella, Phaeoacremonium)",
        "en": "Esca: tiger-stripe leaf pattern and spotted berries; a wood disease.",
        "ar": "الإسكا: تخطط الأوراق كجلد النمر وتبقع الحبات؛ مرض في الخشب.",
        "treat": (["Cut out dead wood well below symptoms", "Protect large pruning wounds"], ["أزل الخشب الميت إلى ما دون الأعراض", "احمِ جروح التقليم الكبيرة"]),
        "prevent": (["Prune in dry weather and disinfect tools", "Remove and burn dead vines"], ["قلّم في الطقس الجاف وعقّم الأدوات", "أزل الكروم الميتة واحرقها"]),
    },
    "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)": {
        "kind": "fungal",
        "cause": "Pseudocercospora vitis",
        "en": "Isariopsis leaf spot: dark irregular spots, early leaf drop.",
        "ar": "تبقع الأوراق: بقع داكنة غير منتظمة وتساقط مبكر للأوراق.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": _FUNGAL_SPOT_P,
    },
    "Orange___Haunglongbing_(Citrus_greening)": {
        "kind": "bacterial",
        "cause": "Candidatus Liberibacter, spread by the Asian citrus psyllid",
        "en": "Citrus greening (HLB): blotchy yellow mottling, lopsided bitter fruit. No cure.",
        "ar": "اخضرار الحمضيات (HLB): تبرقش أصفر غير متماثل وثمار مشوهة مرة. لا علاج له.",
        "treat": (["Confirm with a laboratory test; report to the authorities", "Remove infected trees to protect the orchard"], ["أكّد بفحص مخبري وأبلغ الجهات المختصة", "أزل الأشجار المصابة لحماية البستان"]),
        "prevent": (["Control the citrus psyllid", "Plant only certified nursery stock"], ["كافح بسيلا الحمضيات", "ازرع شتلات معتمدة فقط"]),
    },
    "Peach___Bacterial_spot": {
        "kind": "bacterial",
        "cause": "Xanthomonas arboricola pv. pruni",
        "en": "Bacterial spot: small angular dark spots, shot holes, fruit spots.",
        "ar": "التبقع البكتيري: بقع داكنة زاوية صغيرة وثقوب وبقع على الثمار.",
        "treat": _BACT_T,
        "prevent": _BACT_P,
    },
    "Pepper,_bell___Bacterial_spot": {
        "kind": "bacterial",
        "cause": "Xanthomonas spp.",
        "en": "Bacterial spot: water-soaked spots turning brown, leaf drop.",
        "ar": "التبقع البكتيري: بقع مائية تتحول للبني وتساقط الأوراق.",
        "treat": _BACT_T,
        "prevent": _BACT_P,
    },
    "Potato___Early_blight": {
        "kind": "fungal",
        "cause": "Alternaria solani",
        "en": "Early blight: brown spots with concentric rings on older leaves.",
        "ar": "اللفحة المبكرة: بقع بنية بحلقات متحدة المركز على الأوراق المسنة.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Keep plants well fed (nitrogen, potassium)", "Rotate 2–3 years away from potato and tomato"], ["حافظ على تغذية جيدة (نيتروجين وبوتاسيوم)", "دوّر 2–3 سنوات بعيداً عن البطاطس والطماطم"]),
    },
    "Potato___Late_blight": {
        "kind": "fungal",
        "cause": "Phytophthora infestans (oomycete)",
        "en": "Late blight: dark water-soaked patches, white growth underneath; spreads fast in cool humid weather.",
        "ar": "اللفحة المتأخرة: بقع داكنة مائية مع نمو أبيض أسفل الورقة؛ تنتشر بسرعة في الطقس البارد الرطب.",
        "treat": (
            ["Act within days: apply a registered anti-oomycete fungicide", "Destroy infected plants; do not compost them"],
            ["تصرف خلال أيام: استخدم مبيداً مسجلاً ضد الفطريات البيضية", "أتلف النباتات المصابة ولا تضعها في السماد"],
        ),
        "prevent": (["Use certified seed tubers", "Avoid long leaf wetness; watch cool humid forecasts"], ["استخدم درنات بذور معتمدة", "تجنب بقاء الأوراق مبللة طويلاً وراقب توقعات الطقس البارد الرطب"]),
    },
    "Squash___Powdery_mildew": {
        "kind": "fungal",
        "cause": "Podosphaera xanthii / Erysiphe cichoracearum",
        "en": "Powdery mildew: white powder on leaves, yellowing.",
        "ar": "البياض الدقيقي: مسحوق أبيض على الأوراق واصفرار.",
        "treat": (["Apply sulfur, potassium bicarbonate or a registered fungicide", "Remove the worst leaves"], ["استخدم الكبريت أو بيكربونات البوتاسيوم أو مبيداً مسجلاً", "أزل أسوأ الأوراق"]),
        "prevent": (["Plant tolerant varieties", "Avoid excess nitrogen and crowding"], ["ازرع أصنافاً متحملة", "تجنب زيادة النيتروجين والتزاحم"]),
    },
    "Strawberry___Leaf_scorch": {
        "kind": "fungal",
        "cause": "Diplocarpon earlianum",
        "en": "Leaf scorch: many small purple spots merging into scorched areas.",
        "ar": "احتراق الأوراق: بقع أرجوانية صغيرة كثيرة تندمج في مناطق محترقة.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": _FUNGAL_SPOT_P,
    },
    "Tomato___Bacterial_spot": {
        "kind": "bacterial",
        "cause": "Xanthomonas spp.",
        "en": "Bacterial spot: small dark greasy spots on leaves and fruit.",
        "ar": "التبقع البكتيري: بقع داكنة صغيرة دهنية على الأوراق والثمار.",
        "treat": _BACT_T,
        "prevent": _BACT_P,
    },
    "Tomato___Early_blight": {
        "kind": "fungal",
        "cause": "Alternaria solani",
        "en": "Early blight: target-like brown rings on lower leaves.",
        "ar": "اللفحة المبكرة: حلقات بنية كالهدف على الأوراق السفلى.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": (["Mulch to stop soil splash; remove lower leaves", "Rotate away from tomato and potato"], ["غطِّ التربة لمنع تطاير الطين؛ أزل الأوراق السفلى", "دوّر بعيداً عن الطماطم والبطاطس"]),
    },
    "Tomato___Late_blight": {
        "kind": "fungal",
        "cause": "Phytophthora infestans (oomycete)",
        "en": "Late blight: large dark patches, white growth underneath, fruit rot.",
        "ar": "اللفحة المتأخرة: بقع داكنة كبيرة ونمو أبيض أسفل الورقة وتعفن الثمار.",
        "treat": (["Apply a registered anti-oomycete fungicide immediately", "Remove and destroy infected plants"], ["استخدم فوراً مبيداً مسجلاً ضد الفطريات البيضية", "أزل النباتات المصابة وأتلفها"]),
        "prevent": (["Ventilate greenhouses; avoid leaf wetness", "Do not plant near potatoes"], ["هوِّ البيوت المحمية وتجنب بلل الأوراق", "لا تزرع بالقرب من البطاطس"]),
    },
    "Tomato___Leaf_Mold": {
        "kind": "fungal",
        "cause": "Passalora fulva",
        "en": "Leaf mold: yellow patches on top, olive mould underneath; greenhouses.",
        "ar": "عفن الأوراق: بقع صفراء على السطح وعفن زيتوني أسفلها؛ في البيوت المحمية.",
        "treat": (["Lower humidity below 85% and ventilate", _FUNGAL_SPOT_T[0][1]], ["اخفض الرطوبة تحت 85% وهوِّ البيت", _FUNGAL_SPOT_T[1][1]]),
        "prevent": (["Ventilate and space plants", "Use resistant varieties"], ["هوِّ وباعد بين النباتات", "استخدم أصنافاً مقاومة"]),
    },
    "Tomato___Septoria_leaf_spot": {
        "kind": "fungal",
        "cause": "Septoria lycopersici",
        "en": "Septoria leaf spot: many small round spots with grey centres.",
        "ar": "تبقع سبتوريا: بقع دائرية صغيرة كثيرة بمراكز رمادية.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": _FUNGAL_SPOT_P,
    },
    "Tomato___Spider_mites Two-spotted_spider_mite": {
        "kind": "pest",
        "cause": "Tetranychus urticae",
        "en": "Spider mites: fine yellow stippling, webbing under leaves; worse in hot dry weather.",
        "ar": "العنكبوت الأحمر: تنقيط أصفر دقيق ونسيج تحت الأوراق؛ يزداد في الطقس الحار الجاف.",
        "treat": (
            ["Spray the underside of leaves with water or a registered acaricide", "Release predatory mites (Phytoseiulus) in greenhouses"],
            ["رش أسفل الأوراق بالماء أو بمبيد أكاروسي مسجل", "أطلق المفترسات (Phytoseiulus) في البيوت المحمية"],
        ),
        "prevent": (["Avoid water stress and dust", "Check undersides weekly in summer"], ["تجنب الإجهاد المائي والغبار", "افحص أسفل الأوراق أسبوعياً صيفاً"]),
    },
    "Tomato___Target_Spot": {
        "kind": "fungal",
        "cause": "Corynespora cassiicola",
        "en": "Target spot: brown spots with concentric rings on leaves and fruit.",
        "ar": "التبقع الهدفي: بقع بنية بحلقات متحدة المركز على الأوراق والثمار.",
        "treat": _FUNGAL_SPOT_T,
        "prevent": _FUNGAL_SPOT_P,
    },
    "Tomato___Tomato_Yellow_Leaf_Curl_Virus": {
        "kind": "viral",
        "cause": "TYLCV, spread by the whitefly Bemisia tabaci",
        "en": "Yellow leaf curl virus: small upward-curled yellow leaves, stunting. No cure.",
        "ar": "فيروس تجعد واصفرار أوراق الطماطم: أوراق صغيرة صفراء ملتفة للأعلى وتقزم. لا علاج له.",
        "treat": (
            ["Remove infected plants early and bag them", "Control whiteflies (sticky traps, registered insecticides)"],
            ["أزل النباتات المصابة مبكراً في أكياس", "كافح الذبابة البيضاء (مصائد لاصقة ومبيدات مسجلة)"],
        ),
        "prevent": (["Use insect-proof nets and resistant varieties", "Keep a host-free period between crops"], ["استخدم شباكاً مانعة للحشرات وأصنافاً مقاومة", "اترك فترة خالية من العوائل بين المواسم"]),
    },
    "Tomato___Tomato_mosaic_virus": {
        "kind": "viral",
        "cause": "ToMV, spread by hands, tools and seed",
        "en": "Mosaic virus: light and dark green mosaic, distorted leaves. No cure.",
        "ar": "فيروس الموزاييك: تبرقش أخضر فاتح وداكن وتشوه الأوراق. لا علاج له.",
        "treat": (["Remove infected plants", "Wash hands and disinfect tools between plants"], ["أزل النباتات المصابة", "اغسل اليدين وعقّم الأدوات بين النباتات"]),
        "prevent": (["Use certified seed and resistant varieties", "Do not use tobacco near plants"], ["استخدم بذوراً معتمدة وأصنافاً مقاومة", "لا تستخدم التبغ قرب النباتات"]),
    },
}


def parse_label(label: str) -> tuple[str, str]:
    """'Tomato___Early_blight' → ('Tomato', 'Early blight'); 'Corn_(maize)___healthy' → ('Corn', 'healthy')."""
    crop, _, cond = label.partition("___")
    crop = crop.split("_(")[0].split(",")[0].replace("_", " ").strip()
    cond = cond.replace("_", " ").strip() or "unknown"
    return crop, cond


def advice(label: str) -> dict:
    crop, cond = parse_label(label)
    d = DISEASES.get(label) or (_HEALTHY if cond.lower() == "healthy" else None)
    if d is None:
        return {
            "kind": "unknown",
            "en": f"{crop}: {cond}.",
            "ar": f"{CROPS_AR.get(crop, crop)}: {cond}.",
            "treat": {"en": [], "ar": []},
            "prevent": {"en": [], "ar": []},
            "crop_ar": CROPS_AR.get(crop, crop),
            "safety": LABEL_SAFETY,
        }
    return {
        "kind": d["kind"],
        "cause": d.get("cause", ""),
        "en": d["en"],
        "ar": d["ar"],
        "treat": {"en": d["treat"][0], "ar": d["treat"][1]},
        "prevent": {"en": d["prevent"][0], "ar": d["prevent"][1]},
        "crop_ar": CROPS_AR.get(crop, crop),
        "safety": LABEL_SAFETY if d["kind"] in ("fungal", "bacterial", "pest", "viral") else None,
    }


def field_at(db: Session, org_id: uuid.UUID, lat: float, lon: float) -> Field | None:
    """The organization's field that contains the point (the photo was taken there)."""
    p = Point(lon, lat)
    for f in db.scalars(select(Field).where(Field.org_id == org_id, Field.status != "archived")):
        try:
            if geo.from_db(f.geom).buffer(0.0002).contains(p):  # ~20 m tolerance for phone GPS
                return f
        except Exception:  # noqa: BLE001 - a broken geometry never blocks saving
            continue
    return None


def save(
    db: Session,
    org_id: uuid.UUID,
    user_id: uuid.UUID | None,
    *,
    label: str,
    confidence: float,
    top: list,
    boxes: list,
    model: str,
    runtime: str,
    field: Field | None,
    lat: float | None,
    lon: float | None,
    image_key: str | None,
    notes: str = "",
    taken_at: datetime | None = None,
) -> PlantDetection:
    crop, cond = parse_label(label)
    adv = advice(label)
    det = PlantDetection(
        org_id=org_id,
        user_id=user_id,
        field_id=field.id if field else None,
        label=label,
        crop=crop,
        condition=cond,
        confidence=round(float(confidence), 4),
        top=top[:5],
        boxes=boxes[:50],
        model=model[:80],
        runtime=runtime[:40],
        lat=lat,
        lon=lon,
        image_key=image_key,
        advice=adv,
        notes=notes[:2000],
        taken_at=taken_at or datetime.now(UTC),
    )
    db.add(det)
    if field is not None:
        # a scouting note on the field: the finding appears on the map and in the field's records
        pt = Point(lon, lat) if lat is not None and lon is not None else geo.from_db(field.geom).representative_point()
        healthy = cond.lower() == "healthy"
        sev = None if healthy else (3 if adv["kind"] in ("viral",) or "Late blight" in cond else 2)
        text = f"AI camera: {crop} — {cond} ({confidence * 100:.0f}% confidence). {adv['en']}"
        n = Note(
            org_id=org_id,
            author_id=user_id,
            field_id=field.id,
            geom=geo.to_db(pt),
            category="pest" if adv["kind"] == "pest" else "disease",
            subcategory=f"{crop}: {cond}"[:120],
            text=text,
            color="#12B76A" if healthy else "#E5484D",
            severity=sev,
            photos=[{"key": image_key, "content_type": "image/jpeg"}] if image_key else [],
            observed_at=det.taken_at,
            status="resolved" if healthy else "open",
        )
        db.add(n)
        db.flush()
        det.note_id = n.id
    return det


def out(d: PlantDetection, field_name: str | None = None) -> dict:
    return {
        "id": str(d.id),
        "field_id": str(d.field_id) if d.field_id else None,
        "field_name": field_name,
        "note_id": str(d.note_id) if d.note_id else None,
        "label": d.label,
        "crop": d.crop,
        "condition": d.condition,
        "confidence": d.confidence,
        "top": d.top,
        "boxes": d.boxes,
        "advice": d.advice,
        "model": d.model,
        "runtime": d.runtime,
        "lat": d.lat,
        "lon": d.lon,
        "status": d.status,
        "notes": d.notes,
        "has_image": bool(d.image_key),
        "taken_at": (d.taken_at or d.created_at).isoformat(),
        "created_at": d.created_at.isoformat(),
    }
