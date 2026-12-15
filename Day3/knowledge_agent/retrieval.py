"""
Document loading, access control, chunking and BM25 search (plain Python).
"""

import math
import re
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).parent

STOPWORDS = set("""a an and are as at be by for from has have how i in is it its me my of on or
show tell that the their them there this to was were what when which who why will with you your
please give list all any about over did does do he she his her him they them we our us
before after during each every current currently latest recent summarise summarize summary
trend history time times""".split())


# ---------------- Loading documents ----------------

def load_documents(data_dir):
    """Each .md file = a metadata header, a '---' line, then the body text."""
    docs = []
    for path in sorted((HERE / data_dir).glob("*.md")):
        header, body = path.read_text().split("\n---\n", 1)
        meta = dict(line.split(":", 1) for line in header.strip().splitlines())
        meta = {k.strip(): v.strip() for k, v in meta.items()}
        meta["date"] = date.fromisoformat(meta["date"])
        meta["text"] = body.strip()
        docs.append(meta)
    return docs


# ---------------- Access control ----------------

def can_read(user, doc, levels):
    """Allowed if the subject (patient/project) is assigned to the user AND
    the document's classification is at or below the user's clearance."""
    subject_ok = "*" in user["subjects"] or doc["subject"] in user["subjects"]
    level_ok = levels.index(doc["classification"]) <= levels.index(user["clearance"])
    return subject_ok and level_ok


# ---------------- Understanding the question: subject + dates ----------------

def subject_aliases(docs):
    """Map each subject ID to the words that identify it, e.g.
    P001 -> {'p001', 'ramesh kulkarni', 'ramesh', 'kulkarni'}."""
    aliases = {}
    for d in docs:
        words = {d["subject"].lower(), d["subject_name"].lower()}
        for part in d["subject_name"].lower().split():
            if part not in {"project", "dr", "mr", "mrs", "ms"}:
                words.add(part)
        aliases.setdefault(d["subject"], set()).update(words)
    return aliases


def mentioned_subjects(question, aliases):
    q = question.lower()
    return {s for s, words in aliases.items()
            if any(re.search(r"\b" + re.escape(w) + r"\b", q) for w in words)}


def date_filter(question, today=None):
    """'last 12 months', 'past year', 'last 2 years', 'since 2026' -> earliest date."""
    today = today or date.today()
    q = question.lower()
    m = re.search(r"\b(?:last|past)\s+(\d+)\s+months?\b", q)
    if m:
        months = int(m.group(1))
    elif re.search(r"\b(?:last|past)\s+(?:year|12 months)\b", q):
        months = 12
    else:
        m = re.search(r"\b(?:last|past)\s+(\d+)\s+years?\b", q)
        months = int(m.group(1)) * 12 if m else None
    if months:
        y, mth = divmod(today.year * 12 + today.month - 1 - months, 12)
        return date(y, mth + 1, min(today.day, 28))
    m = re.search(r"\bsince\s+(20\d\d)\b", q)
    if m:
        return date(int(m.group(1)), 1, 1)
    return None


# ---------------- Chunking ----------------

def chunk_documents(docs, max_chars=900):
    """Split each document into chunks of whole lines. Each chunk keeps its
    document's metadata, and a header line so search also matches on
    title / type / subject name."""
    chunks = []
    for d in docs:
        parts, current = [], ""
        for line in d["text"].splitlines():
            if current and len(current) + len(line) > max_chars:
                parts.append(current)
                current = ""
            current += line + "\n"
        parts.append(current)
        for i, part in enumerate(parts, 1):
            header = (f"{d['title']} | {d['type']} | {d['date']} | "
                      f"{d['subject']} {d['subject_name']}")
            chunks.append({"chunk_id": f"{d['doc_id']}#{i}", "doc": d,
                           "text": part.strip(), "search_text": header + "\n" + part})
    return chunks


# ---------------- BM25 search ----------------

DATE_PHRASES = r"\b(?:last|past)\s+(?:\d+\s+)?(?:months?|years?)\b|\bsince\s+20\d\d\b"


def stem(word):
    """Very small stemmer so 'medications'/'medication' and 'delayed'/'delay' match."""
    if len(word) > 4 and word.isalpha():
        return re.sub(r"(ing|ed|es|s|e)$", "", word)
    return word


def tokenize(text):
    words = re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", text.lower())
    return [stem(w) for w in words if len(w) > 1 and w not in STOPWORDS]


def coverage(query_tokens, chunks):
    """Share of the question's words found in the retrieved chunks (0.0 - 1.0)."""
    q = set(query_tokens)
    found = set()
    for c in chunks:
        found |= q & set(tokenize(c["search_text"]))
    return len(found) / len(q) if q else 0.0


def bm25_search(question, chunks, top_k=8, k1=1.5, b=0.75):
    """Classic BM25 ranking. Returns [(score, chunk)] best first."""
    if not chunks:
        return []
    tokenized = [tokenize(c["search_text"]) for c in chunks]
    avg_len = sum(map(len, tokenized)) / len(tokenized)
    doc_freq = Counter(t for toks in tokenized for t in set(toks))
    n = len(chunks)
    query = set(tokenize(question))

    results = []
    for chunk, toks in zip(chunks, tokenized):
        tf = Counter(toks)
        score = 0.0
        for term in query:
            if term not in tf:
                continue
            idf = math.log(1 + (n - doc_freq[term] + 0.5) / (doc_freq[term] + 0.5))
            score += idf * tf[term] * (k1 + 1) / (tf[term] + k1 * (1 - b + b * len(toks) / avg_len))
        if score > 0:
            results.append((round(score, 2), chunk))
    results.sort(key=lambda x: -x[0])
    return results[:top_k]
