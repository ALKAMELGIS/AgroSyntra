"""Stripe integration. Active only when STRIPE_SECRET_KEY is configured."""

import json
from typing import Any

import stripe

from app.core.config import get_settings
from app.core.errors import BadRequest, UpstreamError


def _client() -> stripe.StripeClient:
    s = get_settings()
    if not s.stripe_enabled:
        raise BadRequest("Card payments are not configured on this server; use bank transfer")
    return stripe.StripeClient(s.stripe_secret_key)


def ensure_customer(org) -> str:
    if org.stripe_customer_id:
        return org.stripe_customer_id
    try:
        c = _client().v1.customers.create(params={"name": org.name, "email": org.billing_email or None, "metadata": {"org_id": str(org.id)}})
    except stripe.StripeError as e:
        raise UpstreamError(f"Stripe: {e.user_message or e}") from e
    org.stripe_customer_id = c.id
    return c.id


def create_checkout(invoice, org) -> dict[str, Any]:
    s = get_settings()
    customer = ensure_customer(org)
    params: dict[str, Any] = {
        "mode": "payment",
        "customer": customer,
        "client_reference_id": str(invoice.id),
        "metadata": {"invoice_id": str(invoice.id), "org_id": str(org.id)},
        "payment_intent_data": {"setup_future_usage": "off_session", "metadata": {"invoice_id": str(invoice.id)}},
        "line_items": [{"quantity": ln["quantity"], "price_data": {"currency": invoice.currency.lower(), "unit_amount": ln["unit_cents"], "product_data": {"name": ln["description"]}}} for ln in invoice.lines],
        "success_url": f"{s.public_web_url}/billing?checkout=success&invoice={invoice.id}",
        "cancel_url": f"{s.public_web_url}/billing?checkout=cancelled&invoice={invoice.id}",
    }
    try:
        session = _client().v1.checkout.sessions.create(params=params)
    except stripe.StripeError as e:
        raise UpstreamError(f"Stripe: {e.user_message or e}") from e
    invoice.stripe_checkout_session_id = session.id
    return {"checkout_url": session.url, "session_id": session.id}


def charge_off_session(invoice, org, payment_method_id: str) -> tuple[bool, str | None, str | None]:
    """Returns (succeeded, payment_intent_id, failure_reason)."""
    try:
        pi = _client().v1.payment_intents.create(
            params={
                "amount": invoice.total_cents,
                "currency": invoice.currency.lower(),
                "customer": org.stripe_customer_id,
                "payment_method": payment_method_id,
                "off_session": True,
                "confirm": True,
                "metadata": {"invoice_id": str(invoice.id)},
            }
        )
    except stripe.CardError as e:
        return False, getattr(e, "payment_intent", {}).get("id") if getattr(e, "payment_intent", None) else None, e.user_message
    except stripe.StripeError as e:
        return False, None, str(e)
    return pi.status == "succeeded", pi.id, None if pi.status == "succeeded" else pi.status


def payment_method_of(payment_intent_id: str) -> str | None:
    try:
        pi = _client().v1.payment_intents.retrieve(payment_intent_id)
    except stripe.StripeError:
        return None
    return pi.payment_method if isinstance(pi.payment_method, str) else getattr(pi.payment_method, "id", None)


def refund(payment_intent_id: str, amount_cents: int) -> str:
    try:
        r = _client().v1.refunds.create(params={"payment_intent": payment_intent_id, "amount": amount_cents})
    except stripe.StripeError as e:
        raise UpstreamError(f"Stripe refund failed: {e.user_message or e}") from e
    return r.id


def parse_webhook(payload: bytes, signature: str | None) -> dict[str, Any]:
    """Verifies the Stripe signature, then returns the event as plain JSON.

    StripeObject is not dict-like in recent stripe-python releases, so handlers work on the verified raw payload.
    """
    s = get_settings()
    if not s.stripe_webhook_secret:
        raise BadRequest("Webhook secret not configured")
    try:
        stripe.Webhook.construct_event(payload, signature or "", s.stripe_webhook_secret)
    except (ValueError, stripe.SignatureVerificationError) as e:
        raise BadRequest("Invalid webhook signature") from e
    return json.loads(payload)
