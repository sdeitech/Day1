"""
Data layer: loads every source system into one in-memory store and builds a
small BM25 keyword index for free-text search. No external services needed.
"""

import csv
import json
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
SRC_DIR = DATA_DIR / "sources"

STOPWORDS = set("""a an the and or of to in on at for with by from is are was were be been this that
these those it its as has have had not no do does did patient patients what which who how show give me
tell about please ka ki ke ko hai he kya""".split())


def tokenize(text: str):
    """Words + a crude 6-letter stem, so 'nephrology' matches 'nephrologist', 'referral' matches 'referred'."""
    out = []
    for t in re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", text.lower()):
        if t in STOPWORDS:
            continue
        out.append(t)
        if len(t) > 6 and t.isalpha():
            out.append("~" + t[:6])
    return out


@dataclass
class Document:
    doc_id: str
    patient_id: str
    doc_type: str
    source_system: str
    author: str
    date: str
    sensitivity: str
    text: str
    source: str          # relative path of the ORIGINAL file, used as citation


@dataclass
class Store:
    users: dict = field(default_factory=dict)
    patients: dict = field(default_factory=dict)
    documents: list = field(default_factory=list)        # searchable text docs (incl. lab + med renderings)
    labs: list = field(default_factory=list)             # flat lab result rows
    vitals: dict = field(default_factory=dict)           # patient_id -> list of rows
    vitals_source: dict = field(default_factory=dict)    # patient_id -> source path
    meds: dict = field(default_factory=dict)             # patient_id -> list
    meds_source: dict = field(default_factory=dict)
    master_source: str = ""
    _bm25: "BM25" = None

    def search(self, query, candidate_docs, top_k=5):
        return self._bm25.search(query, candidate_docs, top_k)


class BM25:
    def __init__(self, docs, k1=1.5, b=0.75):
        self.k1, self.b = k1, b
        self.tf = {}
        self.len = {}
        df = Counter()
        for dd in docs:
            toks = tokenize(f"{dd.doc_type} {dd.author} {dd.text}")
            self.tf[dd.doc_id] = Counter(toks)
            self.len[dd.doc_id] = len(toks)
            df.update(set(toks))
        n = max(len(docs), 1)
        self.avgdl = sum(self.len.values()) / n if docs else 1
        self.idf = {t: math.log(1 + (n - f + 0.5) / (f + 0.5)) for t, f in df.items()}

    def score(self, q_tokens, doc_id):
        tf, dl, s = self.tf[doc_id], self.len[doc_id], 0.0
        for t in q_tokens:
            if t in tf:
                f = tf[t]
                s += self.idf.get(t, 0) * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * dl / self.avgdl))
        return s

    def search(self, query, candidate_docs, top_k=5):
        q = tokenize(query)
        scored = [(self.score(q, dd.doc_id), dd) for dd in candidate_docs]
        scored = [x for x in scored if x[0] > 0]
        scored.sort(key=lambda x: (-x[0], x[1].date))
        return scored[:top_k]


def _rel(p: Path) -> str:
    return p.relative_to(SRC_DIR).as_posix()


def _parse_txt(path: Path) -> Document:
    raw = path.read_text(encoding="utf-8")
    head, _, body = raw.partition("\n---\n")
    meta = dict(line.split(": ", 1) for line in head.splitlines() if ": " in line)
    return Document(meta["document_id"], meta["patient_id"], meta["doc_type"], meta["source_system"],
                    meta["author"], meta["date"], meta.get("sensitivity", "normal"), body.strip(), _rel(path))


def load_store() -> Store:
    if not SRC_DIR.exists():
        raise FileNotFoundError("Dataset not found. Run:  python generate_data.py")
    st = Store()
    st.users = {u["user_id"]: u for u in json.loads((DATA_DIR / "users.json").read_text(encoding="utf-8"))}

    master = SRC_DIR / "archive" / "patient_master_index.json"
    st.master_source = _rel(master)
    st.patients = {p["patient_id"]: p for p in json.loads(master.read_text(encoding="utf-8"))}

    # Free-text documents from EHR + archive
    for folder in ("ehr_notes", "archive"):
        for path in sorted((SRC_DIR / folder).glob("*.txt")):
            st.documents.append(_parse_txt(path))

    # Lab system
    for path in sorted((SRC_DIR / "lab_system").glob("*.json")):
        rep = json.loads(path.read_text(encoding="utf-8"))
        src = _rel(path)
        lines = []
        for r in rep["results"]:
            st.labs.append({**r, "patient_id": rep["patient_id"], "date": rep["collected_on"],
                            "panel": rep["panel"], "source": src})
            lines.append(f"{r['test']}: {r['value']} {r['unit']} {('(' + r['flag'] + ')') if r['flag'] else ''}")
        st.documents.append(Document(rep["report_id"], rep["patient_id"], "lab_report", rep["laboratory"],
                                     rep["ordered_by"], rep["collected_on"], "normal",
                                     f"Lab report {rep['panel']} panel.\n" + "\n".join(lines), src))

    # Pharmacy
    for path in sorted((SRC_DIR / "pharmacy").glob("*.json")):
        rx = json.loads(path.read_text(encoding="utf-8"))
        pid, src = rx["patient_id"], _rel(path)
        st.meds[pid] = rx["medications"]
        st.meds_source[pid] = src

    # Vitals
    for path in sorted((SRC_DIR / "vitals_monitor").glob("*.csv")):
        with open(path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        if rows:
            pid = rows[0]["patient_id"]
            st.vitals[pid] = rows
            st.vitals_source[pid] = _rel(path)

    st._bm25 = BM25(st.documents)
    return st


def read_source(rel_path: str) -> str:
    """Return the original file content for a citation (used by the UI)."""
    p = (SRC_DIR / rel_path).resolve()
    if SRC_DIR.resolve() not in p.parents:
        raise ValueError("invalid source path")
    return p.read_text(encoding="utf-8")
