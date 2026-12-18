"""Answers questions such as "Why is Project X late?" from that project's own data.

The answers are built from the approved data and the agent's latest run. Nothing is made up: if a number
is not in the data, it is not in the answer. Only the logged-in user's tenant is searched.
"""

import json
import re

import pandas as pd

import store
from agent import lakh

HELP = ("I can answer about one project or the whole portfolio. Try:\n"
        "- Why is Healthcare Application 2026 late?\n- Why is P005 over budget?\n- What is the forecast for P005?\n"
        "- When will P005 finish?\n- What are the risks of P005?\n- What should the PM do on P005?\n- Which projects are red?")


def find_project(question: str, projects: pd.DataFrame) -> pd.Series | None:
    projects = projects.set_index("project_id", drop=False)
    found = re.search(r"\bP\d{3}\b", question.upper())
    if found and found.group() in set(projects["project_id"]):
        return projects.loc[found.group()].rename(found.group())
    text = " " + " ".join(re.findall(r"[a-z0-9]+", question.lower())) + " "
    named = [p for p in projects.itertuples() if " " + " ".join(re.findall(r"[a-z0-9]+", p.name.lower())) + " " in text]
    if named:  # the longest full name wins, so "Mobile App 2026 II" is not read as "Mobile App 2026"
        best = max(named, key=lambda p: len(p.name))
        return projects.loc[best.project_id].rename(best.project_id)
    # Part of a name, such as "claims platform": most words in common, then a running project, then the newest
    words = set(text.split())
    ranked = sorted(((len(words & set(re.findall(r"[a-z][a-z]+", p.name.lower()))), p.status == "Active", p.start_date, p.project_id)
                     for p in projects.itertuples()), reverse=True)
    if ranked and ranked[0][0] >= 2:
        return projects.loc[ranked[0][3]].rename(ranked[0][3])
    return None


def answer(tenant: store.Tenant, question: str) -> str:
    q = question.lower()
    data = tenant.load()
    forecasts = tenant.ai_table("project_forecasts")
    if forecasts.empty:
        return "The agent has not run yet for your organisation, so there is no forecast to explain."
    latest = forecasts[forecasts["latest"] == 1].set_index("project_id")
    day = forecasts["as_of"].max()
    source = f"\n\nSource: approved project data and the agent's run of {day:%d %b %Y}. AI figures are estimates, not approved figures."
    project = find_project(question, data["projects"])

    if project is None:
        if any(w in q for w in ("red", "amber", "delayed", "at risk", "which", "portfolio", "summary", "all projects")):
            lines = [f"{len(latest)} active projects: " + ", ".join(f"{n} {s.lower()}" for s, n in latest["status"].value_counts().items()) + "."]
            for r in latest.sort_values("over_budget", ascending=False).itertuples():
                if r.rag != "Green":
                    name = data["projects"].set_index("project_id").loc[r.Index, "name"]
                    lines.append(f"- {r.rag}: {name} ({r.Index}), forecast {lakh(r.ai_final)} against {lakh(r.budget)}, finish {r.ai_finish:%d %b %Y} ({r.late_days:+d} days)")
            return "\n".join(lines) + source
        return "I could not tell which project you mean. Use its name or its ID, such as P005.\n\n" + HELP

    pid, name = project.name, project["name"]
    if project["status"] == "Completed":
        return (f"{name} ({pid}) is completed. It finished on {project['actual_finish']:%d %b %Y} and cost {lakh(project['final_cost'])}. "
                "The agent forecasts active projects only." + source)
    r = latest.loc[pid]
    why = json.loads(r["reasons"])
    head = f"**{name} ({pid})**: {r['status'].lower()}, {r['rag'].lower()}."

    if "risk" in q:
        risks = tenant.ai_table("risk_impacts")
        risks = risks[(risks["project_id"] == pid) & (risks["as_of"] == day)].sort_values("expected_cost", ascending=False)
        if risks.empty:
            return head + " No open risks are recorded for unfinished work." + source
        lines = [f"- {x.description} ({x.activity}), probability {x.probability:.0%}: if it happens, {x.if_days} days later and {lakh(x.if_cost)}. "
                 f"Expected: {x.expected_days:.0f} days, {lakh(x.expected_cost)}." for x in risks.itertuples()]
        return head + " Open risks, largest first:\n" + "\n".join(lines) + source
    if any(w in q for w in ("action", "do", "fix", "suggest", "recommend")):
        acts = tenant.ai_table("actions")
        acts = acts[acts["project_id"] == pid]
        if acts.empty:
            return head + " The agent has no suggestions for this project." + source
        lines = [f"- {x.final_text or x.text} [{x.status}]. {x.effect}" for x in acts.itertuples()]
        return head + " Suggestions (the PM accepts, edits or rejects each one):\n" + "\n".join(lines) + source
    if any(w in q for w in ("late", "delay", "finish", "when", "complete", "date", "schedule")):
        acts = tenant.ai_table("activity_forecasts")
        acts = acts[(acts["project_id"] == pid) & (acts["as_of"] == day)]
        behind = acts[acts["actual_end"].isna() & acts["ai_status"].isin(["Delayed", "Late start", "At risk"])]
        finished_late = acts[acts["actual_end"].notna() & (acts["actual_end"] > acts["planned_end"])]
        text = (f"{head} Planned finish {r['planned_finish']:%d %b %Y}. AI expects {r['ai_finish']:%d %b %Y} ({r['late_days']:+d} days), "
                f"likely between {r['low_finish']:%d %b %Y} and {r['high_finish']:%d %b %Y}.")
        if pd.notna(r["pm_finish"]):
            text += f" The PM expects {r['pm_finish']:%d %b %Y}."
        if len(behind):
            text += "\n\nUnfinished work behind plan: " + "; ".join(f"{x.name} ({x.ai_status.lower()})" for x in behind.itertuples()) + "."
        if len(finished_late):
            text += f" {len(finished_late)} finished activities ended later than planned."
        timing = [w for w in why if "schedule" in w.lower() or "days" in w]
        if timing:
            text += "\n\nReasons:\n" + "\n".join(f"- {w}" for w in timing)
        return text + source
    if any(w in q for w in ("why", "budget", "cost", "over", "forecast", "expensive", "money", "spend")):
        text = (f"{head} Approved budget {lakh(r['budget'])}, spent so far {lakh(r['spent'])}. "
                f"AI forecast {lakh(r['ai_final'])} (likely {lakh(r['ai_low'])} to {lakh(r['ai_high'])}), {r['over_budget']:+.0%} against the budget.")
        if pd.notna(r["pm_final"]):
            gap = r["ai_final"] - r["pm_final"]
            text += f" PM forecast {lakh(r['pm_final'])} (entered {r['pm_as_of']:%d %b %Y}); the AI is {lakh(abs(gap))} {'higher' if gap > 0 else 'lower'}."
        return text + "\n\nReasons:\n" + "\n".join(f"- {w}" for w in why) + source
    return f"{head} AI forecast {lakh(r['ai_final'])}, finish {r['ai_finish']:%d %b %Y}.\n\n" + HELP + source
