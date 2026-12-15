"""
Role-based access control (RBAC).

IMPORTANT DESIGN RULE: access is enforced HERE, in code, before any data is
handed to the LLM. The LLM never sees records the user is not allowed to see,
so it cannot leak them even if it is prompted to.
"""

ALL_DOC_TYPES = None  # means "every doc type"

ROLE_POLICY = {
    # ---- HSS (Health app - care team) ----
    "doctor": {"app": "HSS", "scope": "assigned", "doc_types": ALL_DOC_TYPES, "restricted": True,
               "vitals": True, "labs": True, "meds": True, "profile": "full"},
    "nurse": {"app": "HSS", "scope": "ward", "doc_types": ALL_DOC_TYPES, "restricted": False,
              "vitals": True, "labs": True, "meds": True, "profile": "full"},
    "intern": {"app": "HSS", "scope": "assigned", "doc_types": ALL_DOC_TYPES, "restricted": False,
               "vitals": True, "labs": True, "meds": True, "profile": "full"},
    # ---- ESS (Enterprise app - org-wide archive search) ----
    "records_officer": {"app": "ESS", "scope": "all", "doc_types": ALL_DOC_TYPES, "restricted": False,
                        "vitals": True, "labs": True, "meds": True, "profile": "full"},
    "billing_staff": {"app": "ESS", "scope": "all", "doc_types": {"admin_record", "discharge_summary"},
                      "restricted": False, "vitals": False, "labs": False, "meds": False, "profile": "basic"},
}

BASIC_PROFILE_FIELDS = ["patient_id", "mrn", "name", "age", "gender", "ward", "attending", "status"]


class AccessDenied(Exception):
    pass


def policy(user):
    return ROLE_POLICY.get(user["role"], {"app": None, "scope": "none", "doc_types": set(), "restricted": False,
                                          "vitals": False, "labs": False, "meds": False, "profile": "none"})


def check_app(user, app):
    if policy(user)["app"] != app:
        raise AccessDenied(f"{user['name']} ({user['role']}) is not permitted to use the {app} application.")


def can_see_patient(user, patient) -> bool:
    scope = policy(user)["scope"]
    if scope == "all":
        return True
    if scope == "assigned":
        return patient["patient_id"] in user.get("assigned_patients", [])
    if scope == "ward":
        return patient["ward"] == user.get("ward")
    return False


def can_see_doc(user, doc, patient) -> bool:
    pol = policy(user)
    if not can_see_patient(user, patient):
        return False
    if pol["doc_types"] is not None and doc.doc_type not in pol["doc_types"]:
        return False
    if doc.sensitivity == "restricted" and not pol["restricted"]:
        return False
    return True


def can_see_category(user, category) -> bool:
    """category in {'vitals', 'labs', 'meds'}"""
    return bool(policy(user).get(category))


def can_see_restricted(user) -> bool:
    return bool(policy(user)["restricted"])


def filter_profile(user, patient):
    if policy(user)["profile"] == "full":
        return dict(patient)
    return {k: patient[k] for k in BASIC_PROFILE_FIELDS}


def describe_access(user) -> str:
    pol = policy(user)
    scope = {
        "assigned": f"only assigned patients ({', '.join(user.get('assigned_patients', [])) or 'none'})",
        "ward": f"only patients of the {user.get('ward')} ward",
        "all": "all patients in the organization archive",
    }.get(pol["scope"], "no patients")
    types = "all document types" if pol["doc_types"] is None else "only: " + ", ".join(sorted(pol["doc_types"]))
    extras = [c for c in ("vitals", "labs", "meds") if pol.get(c)]
    return (f"Scope: {scope}. Documents: {types}. "
            f"Structured data: {', '.join(extras) if extras else 'none'}. "
            f"Restricted (sensitive) records: {'yes' if pol['restricted'] else 'no'}.")
