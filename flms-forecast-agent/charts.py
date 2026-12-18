"""Charts. The same colour always means the same thing:
blue = actual, orange = AI forecast, green-blue = PM forecast, grey = plan or budget."""

import altair as alt
import pandas as pd

ACTUAL, AI, PM, PLAN, MUTED = "#257de0", "#f47230", "#00a888", "#a9b4b2", "#666666"
L = 100_000  # one lakh


def legend(names: list, colours: list, field: str = "Line"):
    return alt.Color(f"{field}:N", title=None, scale=alt.Scale(domain=names, range=colours), legend=alt.Legend(orient="top"))


def portfolio(rows: pd.DataFrame):
    """Each project: budget, PM forecast, AI forecast with its likely range."""
    data = rows.assign(budget=rows["budget"] / L, pm=rows["pm_final"] / L, ai=rows["ai_final"] / L, low=rows["ai_low"] / L, high=rows["ai_high"] / L)
    order = data.sort_values("over_budget", ascending=False)["name"].tolist()
    y = alt.Y("name:N", sort=order, title=None, axis=alt.Axis(labelLimit=220))
    tip = ["name:N", alt.Tooltip("budget:Q", format=".1f", title="Budget (₹ L)"), alt.Tooltip("pm:Q", format=".1f", title="PM (₹ L)"),
           alt.Tooltip("ai:Q", format=".1f", title="AI (₹ L)"), alt.Tooltip("low:Q", format=".1f", title="AI low"), alt.Tooltip("high:Q", format=".1f", title="AI high")]
    base = alt.Chart(data).encode(y=y, tooltip=tip)
    points = data.melt(["name"], ["budget", "pm", "ai"], "key", "value").replace({"key": {"budget": "Approved budget", "pm": "PM forecast", "ai": "AI forecast"}})
    dots = alt.Chart(points).mark_point(filled=True, size=110, opacity=1).encode(
        y=y, x=alt.X("value:Q", title="₹ lakh", scale=alt.Scale(zero=False)),
        color=legend(["Approved budget", "PM forecast", "AI forecast"], [PLAN, PM, AI], "key"),
        shape=alt.Shape("key:N", scale=alt.Scale(domain=["Approved budget", "PM forecast", "AI forecast"], range=["square", "diamond", "circle"]), legend=None),
        tooltip=["name:N", "key:N", alt.Tooltip("value:Q", format=".1f", title="₹ lakh")])
    return (base.mark_rule(color=AI, strokeWidth=3, opacity=0.35).encode(x="low:Q", x2="high:Q") + dots).properties(height=max(220, 30 * len(data)))


def budget_bars(row: pd.Series):
    data = pd.DataFrame([
        ("Original budget", row["original_budget"], PLAN), ("Approved budget", row["budget"], PLAN), ("Spent so far", row["spent"], ACTUAL),
        ("PM forecast", row["pm_final"], PM), ("AI forecast", row["ai_final"], AI)], columns=["What", "Value", "colour"]).dropna()
    data["Value"] = data["Value"] / L
    data["Label"] = data["Value"].map("₹{:,.1f} L".format)
    base = alt.Chart(data).encode(x=alt.X("What:N", sort=None, title=None, axis=alt.Axis(labelAngle=0, labelOverlap=False, labelLimit=90)), y=alt.Y("Value:Q", title="₹ lakh"))
    bars = base.mark_bar(size=46, cornerRadiusEnd=4).encode(color=alt.Color("colour:N", scale=None), tooltip=["What", "Label"])
    whisker = alt.Chart(pd.DataFrame({"What": ["AI forecast"], "low": [row["ai_low"] / L], "high": [row["ai_high"] / L]})).mark_rule(
        color="#191919", strokeWidth=2).encode(x=alt.X("What:N", sort=None), y="low:Q", y2="high:Q")
    return (bars + base.mark_text(dy=-10, color="#191919").encode(text="Label") + whisker).properties(height=280)


def spending(acts: pd.DataFrame, spend: pd.DataFrame, row: pd.Series, day: pd.Timestamp):
    """Planned spending curve, real spending, and where the AI expects it to end."""
    plan = []
    for a in acts.itertuples():
        days = pd.date_range(a.planned_start, a.planned_end, freq="7D").append(pd.DatetimeIndex([a.planned_end]))
        share = (days - a.planned_start).days / max((a.planned_end - a.planned_start).days, 1)
        plan.append(pd.DataFrame({"date": days, "amount": pd.Series(share).diff().fillna(share[0]).values * a.planned_cost}))
    plan = pd.concat(plan).groupby("date")["amount"].sum().cumsum().reset_index().assign(Line="Planned spending")
    real = spend.groupby("date")["amount"].sum().cumsum().reset_index().assign(Line="Actual spending")
    ahead = pd.DataFrame({"date": [day, row["ai_finish"]], "amount": [row["spent"], row["ai_final"]], "Line": "AI forecast"})
    lines = pd.concat([plan, real, ahead]).assign(value=lambda d: d["amount"] / L)
    chart = alt.Chart(lines).mark_line(strokeWidth=2).encode(
        x=alt.X("date:T", title=None, axis=alt.Axis(format="%b %Y", grid=False)), y=alt.Y("value:Q", title="₹ lakh, total so far"),
        color=legend(["Planned spending", "Actual spending", "AI forecast"], [PLAN, ACTUAL, AI]),
        strokeDash=alt.condition(alt.datum.Line == "AI forecast", alt.value([6, 4]), alt.value([1, 0])),
        tooltip=["Line", alt.Tooltip("date:T", format="%d %b %Y"), alt.Tooltip("value:Q", format=".1f", title="₹ lakh")])
    marks = [chart]
    if pd.notna(row["pm_final"]):
        marks.append(alt.Chart(pd.DataFrame({"date": [row["pm_finish"]], "value": [row["pm_final"] / L], "Line": ["PM forecast"]})).mark_point(
            filled=True, size=140, shape="diamond", color=PM).encode(x="date:T", y="value:Q", tooltip=["Line", alt.Tooltip("value:Q", format=".1f")]))
    today = alt.Chart(pd.DataFrame({"date": [day]})).mark_rule(color=MUTED, strokeDash=[2, 3]).encode(x="date:T")
    return alt.layer(*marks, today).properties(height=290)


def forecast_history(ai: pd.DataFrame, pm: pd.DataFrame, budget: float):
    """How the PM and AI forecasts moved over the last weeks."""
    lines = pd.concat([ai.rename(columns={"forecast_day": "date", "ai_final": "value"})[["date", "value"]].assign(Line="AI forecast"),
                       pm.rename(columns={"as_of": "date", "final_forecast": "value"})[["date", "value"]].assign(Line="PM forecast")])
    lines = lines[lines["date"] >= ai["forecast_day"].min() - pd.Timedelta(days=31)].assign(value=lambda d: d["value"] / L)
    chart = alt.Chart(lines).mark_line(strokeWidth=2, point=True).encode(
        x=alt.X("date:T", title=None, axis=alt.Axis(format="%d %b", grid=False)), y=alt.Y("value:Q", title="₹ lakh", scale=alt.Scale(zero=False)),
        color=legend(["PM forecast", "AI forecast"], [PM, AI]), tooltip=["Line", alt.Tooltip("date:T", format="%d %b %Y"), alt.Tooltip("value:Q", format=".1f")])
    rule = alt.Chart(pd.DataFrame({"value": [budget / L], "label": ["Approved budget"]}))
    return (chart + rule.mark_rule(color=PLAN, strokeDash=[6, 4], strokeWidth=2).encode(y="value:Q")
            + rule.mark_text(align="left", dx=4, dy=-7, color=MUTED).encode(x=alt.value(0), y="value:Q", text="label")).properties(height=260)


def gantt(acts: pd.DataFrame, day: pd.Timestamp):
    """Grey: the plan. Blue: what happened. Orange: what the AI expects for unfinished work."""
    rows = []
    for a in acts.itertuples():
        rows.append((a.name, a.seq, "Plan", a.planned_start, a.planned_end))
        if pd.notna(a.actual_start):
            rows.append((a.name, a.seq, "Actual", a.actual_start, a.actual_end if pd.notna(a.actual_end) else day))
        if pd.isna(a.actual_end):
            rows.append((a.name, a.seq, "AI forecast", max(a.ai_start, day) if pd.notna(a.actual_start) else a.ai_start, a.ai_end))
    data = pd.DataFrame(rows, columns=["Activity", "seq", "Line", "start", "end"])
    order = acts.sort_values("seq")["name"].tolist()
    bars = alt.Chart(data).mark_bar(cornerRadius=3, height=7).encode(
        y=alt.Y("Activity:N", sort=order, title=None), yOffset=alt.YOffset("Line:N", sort=["Plan", "Actual", "AI forecast"]),
        x=alt.X("start:T", title=None, axis=alt.Axis(format="%b %Y")), x2="end:T", color=legend(["Plan", "Actual", "AI forecast"], [PLAN, ACTUAL, AI]),
        tooltip=["Activity", "Line", alt.Tooltip("start:T", format="%d %b %Y"), alt.Tooltip("end:T", format="%d %b %Y")])
    today = alt.Chart(pd.DataFrame({"date": [day]})).mark_rule(color=MUTED, strokeDash=[2, 3]).encode(x="date:T")
    return (bars + today).properties(height=28 * len(order))


def methods(values: dict, highlight: str, fmt: str, height: int = 150):
    data = pd.DataFrame({"Method": list(values), "Value": list(values.values())})
    data["Label"] = data["Value"].map(lambda v: format(v, fmt))
    colours = {"AI forecast": AI, "PM forecast": PM}
    data["colour"] = data["Method"].map(lambda m: colours.get(m, PLAN))
    base = alt.Chart(data).encode(y=alt.Y("Method:N", sort=None, title=None, axis=alt.Axis(labelLimit=200, ticks=False, domain=False)),
                                  x=alt.X("Value:Q", axis=None, scale=alt.Scale(domain=[0, data["Value"].max() * 1.25])))
    return (base.mark_bar(size=20, cornerRadiusEnd=4).encode(color=alt.Color("colour:N", scale=None), tooltip=["Method", "Label"])
            + base.mark_text(align="left", dx=6, color="#191919").encode(text="Label")).properties(height=height)


def by_stage(table: pd.DataFrame):
    rows = []
    for stage, part in table.groupby("stage"):
        for method, column in (("PM forecast", "pm_final"), ("AI forecast", "ai_final"), ("EVM formula", "evm_final")):
            rows.append((stage, method, ((part[column] - part["actual_final"]).abs() / part["actual_final"]).mean(), len(part)))
    data = pd.DataFrame(rows, columns=["Stage", "Line", "Error", "Checkpoints"])
    data["order"] = data["Stage"].map({s: n for n, s in enumerate(["Early", "Middle", "Late"])})
    data["Stage"] = data["Stage"] + " (" + data["Checkpoints"].astype(str) + ")"
    return alt.Chart(data).mark_bar(cornerRadiusEnd=3).encode(
        x=alt.X("Stage:N", sort=alt.EncodingSortField("order"), title="Stage of the project (number of checkpoints)", axis=alt.Axis(labelAngle=0)),
        xOffset=alt.XOffset("Line:N", sort=["PM forecast", "AI forecast", "EVM formula"]), y=alt.Y("Error:Q", title="Average error", axis=alt.Axis(format="%")),
        color=legend(["PM forecast", "AI forecast", "EVM formula"], [PM, AI, PLAN]),
        tooltip=["Stage", "Line", alt.Tooltip("Error:Q", format=".1%")]).properties(height=260)


def actual_vs_forecast(table: pd.DataFrame):
    data = pd.concat([table.assign(Line="PM forecast", forecast=table["pm_final"]), table.assign(Line="AI forecast", forecast=table["ai_final"])])
    data = data.assign(actual=data["actual_final"] / L, forecast=data["forecast"] / L)
    top = float(max(data["actual"].max(), data["forecast"].max()))
    low = float(min(data["actual"].min(), data["forecast"].min()))
    dots = alt.Chart(data).mark_circle(size=40, opacity=0.6).encode(
        x=alt.X("actual:Q", title="Real final cost (₹ lakh)", scale=alt.Scale(zero=False)), y=alt.Y("forecast:Q", title="Forecast (₹ lakh)", scale=alt.Scale(zero=False)),
        color=legend(["PM forecast", "AI forecast"], [PM, AI]),
        tooltip=["project_id", "Line", alt.Tooltip("as_of:T", format="%d %b %Y", title="Checkpoint"), alt.Tooltip("actual:Q", format=".1f"), alt.Tooltip("forecast:Q", format=".1f")])
    exact = alt.Chart(pd.DataFrame({"v": [low, top]})).mark_line(color=MUTED, strokeDash=[6, 4]).encode(x="v:Q", y="v:Q")
    return (dots + exact).properties(height=300)


def risk_bars(risks: pd.DataFrame):
    data = risks.assign(cost=risks["expected_cost"] / L, label=risks["description"] + " · " + risks["project"])
    base = alt.Chart(data).encode(y=alt.Y("label:N", sort="-x", title=None, axis=alt.Axis(labelLimit=320, labelOverlap=False)),
                                  x=alt.X("cost:Q", title="Expected cost (₹ lakh) = probability × cost if it happens"))
    return (base.mark_bar(color=AI, size=14, cornerRadiusEnd=3).encode(tooltip=["description", "project", alt.Tooltip("probability:Q", format=".0%"),
                                                                                alt.Tooltip("cost:Q", format=".2f", title="Expected ₹ L"), "expected_days"])
            + base.mark_text(align="left", dx=4, color=MUTED).encode(text=alt.Text("cost:Q", format=".1f"))).properties(height=max(150, 30 * len(data)))


def importance(values: pd.DataFrame, names: dict):
    data = values.assign(Input=values["feature"].map(names), value=values["value"].clip(lower=0))
    base = alt.Chart(data).encode(y=alt.Y("Input:N", sort="-x", title=None, axis=alt.Axis(labelLimit=260)), x=alt.X("value:Q", axis=None))
    return (base.mark_bar(color=AI, size=12, cornerRadiusEnd=3) + base.mark_text(align="left", dx=4, color=MUTED).encode(
        text=alt.Text("value:Q", format=".4f"))).properties(height=320)
