"""Operational commands.

python -m app.cli seed                      # plans + credit packs
python -m app.cli create-owner EMAIL        # platform super-admin (password from AGS_OWNER_PASSWORD or prompt)
python -m app.cli set-password EMAIL        # a new password for an existing account (asked twice, never shown)
python -m app.cli renew                     # subscription renewals (run hourly from cron)
python -m app.cli monitor                   # new satellite images + weather → alerts (cron, e.g. every 6 h)
python -m app.cli wait-db [SECONDS]         # block until the database accepts TCP connections (default 90 s)
python -m app.cli copy-from-postgres URL    # move an existing PostgreSQL database into the SQLite file (once)
python -m app.cli dedupe-operations [--apply] [ORG_ID]  # remove exact duplicate operations (dry run unless --apply)
"""

import getpass
import os
import sys
import time

from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError

from app.core.permissions import Role
from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models import Membership, Organization, User
from app.services import billing


def _ask_password(minimum: int) -> str | None:
    """Asked twice and compared (the typing is hidden, so a typo would otherwise go unnoticed)."""
    pw = os.environ.get("AGS_OWNER_PASSWORD")
    if pw is None:
        pw = getpass.getpass("Password: ")
        if getpass.getpass("Password again: ") != pw:
            print("the two passwords are not the same, nothing changed")
            return None
    if len(pw) < minimum:
        print(f"password must be at least {minimum} characters")
        return None
    return pw


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    cmd = argv[0]
    if cmd == "wait-db":
        return wait_db(float(argv[1]) if len(argv) > 1 else 90)
    if cmd == "copy-from-postgres":  # one-time move of an existing PostgreSQL database into the SQLite file
        from app.db.session import engine
        from app.db.sqlite_support import copy_from_postgres

        if engine.dialect.name != "sqlite" or len(argv) < 2:
            print("usage (with DATABASE_URL unset or sqlite): python -m app.cli copy-from-postgres postgresql+psycopg://user:pass@host:5432/db")
            return 2
        counts = copy_from_postgres(argv[1], engine)
        print(f"copied {sum(counts.values())} rows from {sum(1 for v in counts.values() if v)} tables")
        return 0
    db = SessionLocal()
    try:
        if cmd == "seed":
            billing.seed_catalog(db)
            db.commit()
            print("catalog seeded")
        elif cmd == "create-owner":
            email = argv[1].lower()
            u = db.scalars(select(User).where(User.email == email)).first()
            if u is not None and u.is_superadmin:
                print(f"{email} is already the owner (to change its password: python -m app.cli set-password {email})")
                return 0
            pw = _ask_password(12)
            if pw is None:
                return 2
            billing.seed_catalog(db)
            if u is None:
                u = User(email=email, password_hash=hash_password(pw), full_name="Platform owner")
                org = Organization(name="AgroSyntra HQ", billing_email=email)
                db.add_all([u, org])
                db.flush()
                db.add(Membership(user_id=u.id, org_id=org.id, role=Role.owner))
                billing.provision_org(db, org)
            u.is_superadmin = True
            u.is_active = True
            db.commit()
            print(f"owner ready: {email}")
        elif cmd == "set-password":
            email = argv[1].lower()
            u = db.scalars(select(User).where(User.email == email)).first()
            if u is None:
                print(f"no account {email}")
                return 2
            pw = _ask_password(12 if u.is_superadmin else 10)
            if pw is None:
                return 2
            from app.models import RefreshToken

            u.password_hash = hash_password(pw)
            u.is_active = True
            for t in db.scalars(select(RefreshToken).where(RefreshToken.user_id == u.id)):
                db.delete(t)  # every device signs in again with the new password
            db.commit()
            print(f"password changed: {email}")
        elif cmd == "monitor":
            from app.services.monitoring import scan_all

            print(scan_all(db))
        elif cmd == "dedupe-operations":
            from app.services.op_dedupe import dedupe_operations

            apply = "--apply" in argv
            org = next((a for a in argv[1:] if not a.startswith("--")), None)
            r = dedupe_operations(db, org_id=org, apply=apply)
            if apply:
                db.commit()
            print(("removed" if apply else "would remove (dry run, add --apply)") + f" {r['removed']} of {r['checked']} operations in {r['groups']} groups")
            for line in r["report"][:40]:
                print("  " + line)
        elif cmd == "renew":
            stats = billing.run_renewals(db)
            db.commit()
            print(stats)
        else:
            print(__doc__)
            return 1
    finally:
        db.close()
    return 0


def wait_db(timeout_s: float) -> int:
    from app.core.config import get_settings

    if get_settings().database_url.startswith("sqlite"):
        return 0  # a local file: nothing to wait for
    from app.db.session import engine

    deadline = time.monotonic() + timeout_s
    while True:
        try:
            with engine.connect() as c:
                c.execute(text("SELECT 1"))
            print("database ready")
            return 0
        except OperationalError as e:
            if time.monotonic() > deadline:
                print(f"database not reachable after {timeout_s:.0f}s: {e.orig}")
                return 3
            time.sleep(2)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
