from enum import StrEnum


class Role(StrEnum):
    owner = "owner"
    admin = "admin"
    agronomist = "agronomist"
    operator = "operator"
    viewer = "viewer"


class Perm(StrEnum):
    org_manage = "org:manage"
    members_manage = "members:manage"
    billing_manage = "billing:manage"
    billing_read = "billing:read"
    fields_read = "fields:read"
    fields_write = "fields:write"
    analysis_run = "analysis:run"
    prescriptions_write = "prescriptions:write"
    sampling_write = "sampling:write"
    trials_write = "trials:write"
    operations_write = "operations:write"
    notes_write = "notes:write"
    reports_create = "reports:create"


_ALL = set(Perm)
_AGRONOMIST = {
    Perm.billing_read,
    Perm.fields_read,
    Perm.fields_write,
    Perm.analysis_run,
    Perm.prescriptions_write,
    Perm.sampling_write,
    Perm.trials_write,
    Perm.operations_write,
    Perm.notes_write,
    Perm.reports_create,
}

ROLE_PERMISSIONS: dict[Role, set[Perm]] = {
    Role.owner: _ALL,
    Role.admin: _ALL,
    Role.agronomist: _AGRONOMIST,
    Role.operator: {Perm.fields_read, Perm.sampling_write, Perm.operations_write, Perm.notes_write},
    Role.viewer: {Perm.fields_read},
}

# Roles an actor may assign. Only owners can create other owners/admins.
ASSIGNABLE_BY: dict[Role, set[Role]] = {
    Role.owner: set(Role),
    Role.admin: {Role.agronomist, Role.operator, Role.viewer},
}


def has_perm(role: Role | str, perm: Perm) -> bool:
    return perm in ROLE_PERMISSIONS.get(Role(role), set())
