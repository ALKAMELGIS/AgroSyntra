"""Stripe card flow with a stubbed Stripe client and genuinely signed webhooks (real signature verification)."""

import hashlib
import hmac
import json
import time
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace as NS

import pytest

from app.core.config import get_settings
from app.services import payments
from tests.conftest import needs_db

pytestmark = needs_db
WHSEC = "whsec_test_secret_for_agrosyntra"


class FakeStripe:
    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.charge_status = "succeeded"
        v1 = NS()
        v1.customers = NS(create=lambda params: self._rec("customers.create", params, NS(id="cus_test123")))
        v1.checkout = NS(sessions=NS(create=lambda params: self._rec("checkout.create", params, NS(id="cs_test_1", url="https://checkout.stripe.test/cs_test_1"))))
        v1.payment_intents = NS(
            create=lambda params: self._rec("pi.create", params, NS(id="pi_renewal_1", status=self.charge_status)),
            retrieve=lambda pid: self._rec("pi.retrieve", {"id": pid}, NS(id=pid, payment_method="pm_card_visa")),
        )
        v1.refunds = NS(create=lambda params: self._rec("refunds.create", params, NS(id="re_test_1")))
        self.v1 = v1

    def _rec(self, name, params, result):
        self.calls.append((name, params))
        return result


@pytest.fixture()
def stripe_on(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "stripe_secret_key", "sk_test_fake")
    monkeypatch.setattr(s, "stripe_webhook_secret", WHSEC)
    fake = FakeStripe()
    monkeypatch.setattr(payments, "_client", lambda: fake)
    return fake


def signed(payload: dict) -> tuple[bytes, str]:
    body = json.dumps(payload).encode()
    ts = int(time.time())
    sig = hmac.new(WHSEC.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    return body, f"t={ts},v1={sig}"


def checkout_completed(invoice_id: str) -> dict:
    return {
        "id": f"evt_{uuid.uuid4().hex[:10]}",
        "object": "event",
        "type": "checkout.session.completed",
        "api_version": "2024-06-20",
        "data": {"object": {"id": "cs_test_1", "object": "checkout.session", "payment_status": "paid", "payment_intent": "pi_checkout_1", "customer": "cus_test123", "metadata": {"invoice_id": invoice_id}}},
    }


def test_card_checkout_webhook_activation_and_off_session_renewal(client, make_account, owner, stripe_on, db):
    from app.models import Subscription
    from app.services import billing

    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "professional", "interval": "month", "method": "stripe"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "pending_payment" and body["checkout_url"] == "https://checkout.stripe.test/cs_test_1"
    inv_id = body["invoice"]["id"]
    params = dict(stripe_on.calls)["checkout.create"]
    assert params["mode"] == "payment" and params["customer"] == "cus_test123"
    assert params["payment_intent_data"]["setup_future_usage"] == "off_session"
    assert params["line_items"][0]["price_data"]["unit_amount"] == 7900 and params["metadata"]["invoice_id"] == inv_id
    assert params["success_url"].startswith(get_settings().public_web_url)
    assert client.get("/api/v1/billing", headers=a.h).json()["plan"]["code"] == "free"  # nothing activates before payment

    # tampered signature is rejected and changes nothing
    payload, sig = signed(checkout_completed(inv_id))
    bad = client.post("/api/v1/billing/stripe/webhook", content=payload, headers={"Stripe-Signature": sig[:-4] + "0000"})
    assert bad.status_code == 400
    assert client.get("/api/v1/billing", headers=a.h).json()["plan"]["code"] == "free"

    ok = client.post("/api/v1/billing/stripe/webhook", content=payload, headers={"Stripe-Signature": sig})
    assert ok.status_code == 200, ok.text
    b = client.get("/api/v1/billing", headers=a.h).json()
    assert b["plan"]["code"] == "professional" and b["wallet"]["balance"] == 20 + 1000
    assert b["subscription"]["payment_method"] == "stripe"
    # duplicate delivery (Stripe retries) is idempotent
    payload2, sig2 = signed(checkout_completed(inv_id))
    assert client.post("/api/v1/billing/stripe/webhook", content=payload2, headers={"Stripe-Signature": sig2}).status_code == 200
    assert client.get("/api/v1/billing", headers=a.h).json()["wallet"]["balance"] == 1020

    sub = db.query(Subscription).filter_by(org_id=uuid.UUID(a.org_id), status="active").one()
    assert sub.stripe_payment_method_id == "pm_card_visa"
    sub.current_period_end = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    stats = billing.run_renewals(db)
    db.commit()
    assert stats["renewed"] >= 1
    pi = [p for n, p in stripe_on.calls if n == "pi.create"][-1]
    assert pi["off_session"] is True and pi["confirm"] is True and pi["payment_method"] == "pm_card_visa" and pi["amount"] == 7900
    b = client.get("/api/v1/billing", headers=a.h).json()
    assert b["subscription"]["status"] == "active" and b["wallet"]["balance"] == 2020

    # card refund goes through Stripe
    pays = client.get("/api/v1/admin/payments", headers=owner.h).json()["items"]
    renewal = next(p for p in pays if p["provider_ref"] == "pi_renewal_1")
    rf = client.post(f"/api/v1/admin/payments/{renewal['id']}/refund", headers=owner.h, json={"amount_cents": 2000, "reason": "Partial goodwill"})
    assert rf.status_code == 200 and rf.json()["provider_ref"] == "re_test_1"
    assert dict(stripe_on.calls)["refunds.create"] == {"payment_intent": "pi_renewal_1", "amount": 2000}
    assert rf.json()["payment"]["status"] == "partially_refunded"


def test_declined_off_session_renewal_goes_past_due(client, make_account, stripe_on, db):
    from app.models import Subscription
    from app.services import billing

    a = make_account()
    inv_id = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "basic", "method": "stripe"}).json()["invoice"]["id"]
    payload, sig = signed(checkout_completed(inv_id))
    assert client.post("/api/v1/billing/stripe/webhook", content=payload, headers={"Stripe-Signature": sig}).status_code == 200
    stripe_on.charge_status = "requires_payment_method"
    sub = db.query(Subscription).filter_by(org_id=uuid.UUID(a.org_id), status="active").one()
    sub.current_period_end = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    billing.run_renewals(db)
    db.commit()
    db.refresh(sub)
    assert sub.status == "past_due"
    invoices = client.get("/api/v1/billing/invoices", headers=a.h).json()
    assert invoices[0]["status"] == "open" and invoices[0]["meta"]["renewal_of"]


def test_card_payments_disabled_without_keys(client, make_account, monkeypatch):
    monkeypatch.setattr(get_settings(), "stripe_secret_key", None)
    a = make_account()
    r = client.post("/api/v1/billing/change-plan", headers=a.h, json={"plan_code": "basic", "method": "stripe"})
    assert r.status_code == 400 and "bank transfer" in r.json()["detail"]["message"]
    assert client.get("/api/v1/billing", headers=a.h).json()["card_payments_enabled"] is False
