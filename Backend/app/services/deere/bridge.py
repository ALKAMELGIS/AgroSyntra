"""The fleet connector (machines, location history, prescription files) on top of an account connected in Integrations.

Same John Deere sign-in, so a customer connects once: the platform application's credentials are filled in here (never stored
on the connection), the organisations are the ones selected in Integrations, and token refreshes go through the shared,
serialised refresh that saves rotated tokens immediately.
"""
from __future__ import annotations

import time

from sqlalchemy import select
from sqlalchemy.orm import object_session

from app.models import DeereOrganization, FleetConnection
from app.services.deere import app as deere_app
from app.services.deere.client import DeereAuthError, DeereError, refresh_tokens
from app.services.fleet.base import AuthRequired, ConnectorError
from app.services.fleet.providers import JohnDeereConnector
from app.services.fleet.secrets import unseal


def managed_connector(conn: FleetConnection) -> JohnDeereConnector:
    db = object_session(conn)
    if db is None:
        raise ConnectorError("Connection is not attached to a session")
    cfg = deere_app.config(db)
    orgs = [o.deere_id for o in db.scalars(select(DeereOrganization).where(DeereOrganization.connection_id == conn.id, DeereOrganization.selected.is_(True),
                                                                          DeereOrganization.access == "granted").order_by(DeereOrganization.name))]
    preferred = (conn.config or {}).get("files_organization_id")
    if preferred in orgs:
        orgs.remove(preferred)
        orgs.insert(0, preferred)
    c = JohnDeereConnector({**(conn.config or {}), "client_id": cfg["client_id"], "api_base": cfg["api_base"], "organization_ids": orgs,
                            "organization_id": orgs[0] if orgs else None}, unseal(conn.secret_enc))

    def refresh() -> None:
        if not cfg["source"]:
            raise AuthRequired("John Deere isn't set up on this platform")
        stored = unseal(db.scalar(select(FleetConnection.secret_enc).where(FleetConnection.id == conn.id)))
        if stored.get("access_token") and stored["access_token"] != c.secrets.get("access_token") and float(stored.get("expires_at") or 0) > time.time() + 120:
            c.secrets.update(stored)  # refreshed a moment ago by the field sync
            return
        try:
            c.secrets.update(refresh_tokens(db, conn, cfg, force=True))
        except DeereAuthError as e:
            raise AuthRequired(str(e)) from e
        except DeereError as e:
            raise ConnectorError(str(e)) from e

    c.refresh = refresh  # type: ignore[method-assign]
    return c
