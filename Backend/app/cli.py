"""Operational commands.

    python -m app.cli seed                      # plans + credit packs
    python -m app.cli create-owner EMAIL        # platform super-admin (password from AGS_OWNER_PASSWORD or prompt)
    python -m app.cli renew                     # subscription renewals (run hourly from cron)
    python -m app.cli monitor                   # new satellite images + weather → alerts (cron, e.g. every 6 h)
    python -m app.cli wait-db [SECONDS]         # block until the database accepts TCP connections (default 90 s)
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


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    cmd = argv[0]
    if cmd == "wait-db":
        return wait_db(float(argv[1]) if len(argv) > 1 else 90)
    db = SessionLocal()
    try:
        if cmd == "seed":
            billing.seed_catalog(db)
            db.commit()
            print("catalog seeded")
        elif cmd == "create-owner":
            email = argv[1].lower()
            pw = os.environ.get("AGS_OWNER_PASSWORD") or getpass.getpass("Password: ")
            if len(pw) < 12:
                print("password must be at least 12 characters")
                return 2
            billing.seed_catalog(db)
            u = db.scalars(select(User).where(User.email == email)).first()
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
        elif cmd == "monitor":
            from app.services.monitoring import scan_all

            print(scan_all(db))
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
