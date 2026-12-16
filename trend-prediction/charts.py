"""Charts for the dashboard. Real values are blue, the model is orange, the baseline is grey."""

import altair as alt
import numpy as np
import pandas as pd

import ess
import hss

BLUE, ORANGE, GREY, MUTED = "#257de0", "#f47230", "#a9b4b2", "#666666"
WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def time_axis(days: int = 99):
    """One label a day for a short period, otherwise about eight labels."""
    ticks = {"interval": "day", "step": 1} if days <= 8 else 8
    return alt.X("date:T", title=None, axis=alt.Axis(format="%d %b", labelAngle=0, grid=False, tickCount=ticks))


def colours(names: list, values: list, title=None):
    return alt.Color("Line:N", title=title, scale=alt.Scale(domain=names, range=values), legend=alt.Legend(orient="top", title=title))


def two_lines(wide: pd.DataFrame, real: str, model: str, height: int = 270, marks: list | None = None):
    """Real and model values by day. `marks` are (day, name) events, drawn as dashed lines."""
    line = wide.melt("date", [real, model], "Line", "Value")
    chart = alt.Chart(line).mark_line(strokeWidth=2).encode(
        x=time_axis(), y=alt.Y("Value:Q", title=None), color=colours([real, model], [BLUE, ORANGE]))
    near = alt.selection_point(nearest=True, on="pointerover", fields=["date"], empty=False)
    dots = chart.mark_circle(size=70).encode(opacity=alt.condition(near, alt.value(1), alt.value(0)), tooltip=[
        alt.Tooltip("date:T", format="%a %d %b %Y", title="Day"), alt.Tooltip("Line:N", title="Line"), alt.Tooltip("Value:Q", format=",.0f")]).add_params(near)
    layers = [chart, dots]
    if marks:
        events = pd.DataFrame(marks, columns=["date", "name"]).assign(date=lambda d: pd.to_datetime(d["date"])).sort_values("date")
        crowded = events["date"].diff(-1).abs() < pd.Timedelta(days=20)  # then the name goes to the left of its line
        layers.append(alt.Chart(events).mark_rule(color=MUTED, strokeDash=[4, 4]).encode(x="date:T"))
        for side, dx, part in (("right", -4, events[crowded]), ("left", 4, events[~crowded])):
            layers.append(alt.Chart(part).mark_text(align=side, dx=dx, dy=6, color=MUTED, fontSize=11).encode(x="date:T", y=alt.value(0), text="name"))
    return alt.layer(*layers).properties(height=height)


def methods(values: dict, chosen: str, style: str, height: int = 130):
    """One bar per method. The chosen model is orange."""
    data = pd.DataFrame({"Method": list(values), "Value": [float(v) for v in values.values()]})
    data["Label"] = data["Value"].map(lambda v: format(v, style))
    base = alt.Chart(data).encode(
        y=alt.Y("Method:N", sort=None, title=None, axis=alt.Axis(labelLimit=220, ticks=False, domain=False)),
        x=alt.X("Value:Q", axis=None, scale=alt.Scale(domain=[0, data["Value"].max() * 1.2])))
    bars = base.mark_bar(size=20, cornerRadiusEnd=4).encode(
        color=alt.condition(alt.datum.Method == chosen, alt.value(ORANGE), alt.value(GREY)), tooltip=["Method", alt.Tooltip("Label:N", title="Score")])
    return (bars + base.mark_text(align="left", dx=6, color="#191919").encode(text="Label")).properties(height=height)


def split(parts: list):
    """Which dates were used for training, choosing the model and testing."""
    data = pd.DataFrame(parts, columns=["Part", "start", "end", "rows"])
    data["middle"] = data["start"] + (data["end"] - data["start"]) / 2
    data["Label"] = data["Part"] + ": " + data["rows"].map("{:,} rows".format)
    base = alt.Chart(data)
    bars = base.mark_bar(size=34, cornerRadius=4, stroke="white", strokeWidth=2).encode(
        x=alt.X("start:T", title=None, axis=alt.Axis(format="%d %b %Y", grid=False, tickCount=6)), x2="end:T",
        color=alt.Color("Part:N", scale=alt.Scale(domain=["Train", "Validate", "Test"], range=[BLUE, GREY, ORANGE]), legend=None),
        tooltip=["Part", alt.Tooltip("start:T", format="%d %b %Y"), alt.Tooltip("end:T", format="%d %b %Y"), alt.Tooltip("rows:Q", format=",")])
    return (bars + base.mark_text(dy=-28, color="#191919").encode(x="middle:T", text="Label")).properties(height=110)


def confusion(found: dict):
    data = pd.DataFrame([
        ("Risk", "Flagged", found["Caught (TP)"], "caught"), ("Risk", "Not flagged", found["Missed (FN)"], "missed"),
        ("No risk", "Flagged", found["False alarms (FP)"], "false alarms"), ("No risk", "Not flagged", found["Correct no-risk (TN)"], "correct"),
    ], columns=["Next day", "Model", "Days", "Meaning"])
    data["Label"] = data["Days"].astype(str) + " " + data["Meaning"]
    base = alt.Chart(data).encode(
        x=alt.X("Model:N", sort=["Flagged", "Not flagged"], title="What the model said", axis=alt.Axis(labelAngle=0, orient="top")),
        y=alt.Y("Next day:N", sort=["Risk", "No risk"], title="What really happened"))
    boxes = base.mark_rect(stroke="white", strokeWidth=3, cornerRadius=4).encode(
        color=alt.Color("Days:Q", scale=alt.Scale(range=["#e3eefb", "#1b5fab"]), legend=None), tooltip=["Next day", "Model", "Days", "Meaning"])
    words = base.mark_text(fontSize=15, fontWeight="bold").encode(
        text="Label", color=alt.condition(alt.datum.Days > data["Days"].max() * 0.6, alt.value("white"), alt.value("#191919")))
    return (boxes + words).properties(height=250)


def limit_curve(actual: pd.Series, chance: pd.Series, limit: float):
    rows = []
    for t in np.arange(0.05, 0.96, 0.05):
        found = hss.score(actual, (chance >= t).astype(int))
        rows += [(t, "Recall", found["Recall"]), (t, "Precision", found["Precision"])]
    data = pd.DataFrame(rows, columns=["limit", "Line", "Value"])
    lines = alt.Chart(data).mark_line(strokeWidth=2, point=alt.OverlayMarkDef(size=45)).encode(
        x=alt.X("limit:Q", title="Flag limit", axis=alt.Axis(format="%", grid=False)),
        y=alt.Y("Value:Q", title=None, scale=alt.Scale(domain=[data["Value"].min() - 0.03, 1]), axis=alt.Axis(format="%")),
        color=colours(["Recall", "Precision"], [BLUE, ORANGE]),
        tooltip=["Line", alt.Tooltip("limit:Q", format=".0%", title="Flag limit"), alt.Tooltip("Value:Q", format=".1%")])
    rule = alt.Chart(pd.DataFrame({"limit": [limit]})).mark_rule(color=MUTED, strokeDash=[6, 4], strokeWidth=1.5).encode(x="limit:Q")
    return (lines + rule).properties(height=250)


def score_spread(actual: pd.Series, chance: pd.Series, limit: float):
    """How the risk scores are spread over days that did and did not end in risk."""
    data = pd.DataFrame({"low": (chance * 10).clip(upper=9.99).astype(int) / 10, "Line": actual.map({1: "Risk next day", 0: "No risk next day"})})
    data = data.groupby(["low", "Line"]).size().rename("Days").reset_index()
    data["high"] = data["low"] + 0.1
    data["top"] = data.groupby("low")["Days"].cumsum()  # one group on top of the other
    data["bottom"] = data["top"] - data["Days"]
    bars = alt.Chart(data).mark_rect(stroke="white", strokeWidth=1).encode(
        x=alt.X("low:Q", title="Risk score from the model", axis=alt.Axis(format="%", grid=False), scale=alt.Scale(domain=[0, 1])), x2="high:Q",
        y=alt.Y("bottom:Q", title="Patient-days"), y2="top:Q", color=colours(["No risk next day", "Risk next day"], [GREY, BLUE]),
        tooltip=["Line", "Days", alt.Tooltip("low:Q", format=".0%", title="Score from"), alt.Tooltip("high:Q", format=".0%", title="to")])
    rule = alt.Chart(pd.DataFrame({"low": [limit]})).mark_rule(color=MUTED, strokeDash=[6, 4], strokeWidth=1.5).encode(x="low:Q")
    return (bars + rule).properties(height=250)


FEATURE_NAMES = {"spo2_min": "Lowest SpO2 today", "spo2": "Average SpO2 today", "spo2_change": "SpO2 change", "spo2_before": "SpO2 on earlier days",
                 "heart_rate": "Average heart rate today", "heart_rate_change": "Heart rate change", "heart_rate_before": "Heart rate on earlier days",
                 "systolic_bp": "Average BP today", "systolic_bp_change": "BP change", "systolic_bp_before": "BP on earlier days",
                 "systolic_bp_max": "Highest BP today", "risk_today": "Limit crossed today"}


def importance(values: pd.Series):
    data = values.clip(lower=0).rename(FEATURE_NAMES).rename("Value").rename_axis("Input").reset_index()
    base = alt.Chart(data).encode(
        y=alt.Y("Input:N", sort="-x", title=None, axis=alt.Axis(labelLimit=220, ticks=False, domain=False)),
        x=alt.X("Value:Q", axis=None, scale=alt.Scale(domain=[0, data["Value"].max() * 1.15])))
    return (base.mark_bar(color=ORANGE, size=13, cornerRadiusEnd=4).encode(tooltip=["Input", alt.Tooltip("Value:Q", format=".3f", title="Drop in score")])
            + base.mark_text(align="left", dx=6, color=MUTED).encode(text=alt.Text("Value:Q", format=".3f"))).properties(height=290)


def patient_map(today: pd.DataFrame, names: pd.Series, chance: pd.Series):
    """Every patient of one evening. Top left means oxygen falls while the heart rate rises."""
    data = pd.DataFrame({"Patient": names, "spo2": today["spo2_change"], "hr": today["heart_rate_change"], "score": chance,
                         "Line": (chance >= 0.5).map({True: "Review", False: "OK"})})
    points = alt.Chart(data).mark_point(filled=True, size=90, opacity=0.85).encode(
        x=alt.X("spo2:Q", title="SpO2 change from own average", axis=alt.Axis(grid=False, format="+.0f", tickCount=10)),
        y=alt.Y("hr:Q", title="Heart rate change", axis=alt.Axis(format="+.0f")),
        color=colours(["Review", "OK"], [ORANGE, BLUE]), shape=alt.Shape("Line:N", scale=alt.Scale(domain=["Review", "OK"], range=["triangle-up", "circle"]), legend=None),
        tooltip=["Patient", alt.Tooltip("score:Q", format=".0%", title="Risk score"), alt.Tooltip("spo2:Q", format="+.1f", title="SpO2 change"), alt.Tooltip("hr:Q", format="+.1f", title="Heart rate change")])
    zero = alt.Chart(pd.DataFrame({"z": [0]})).mark_rule(color=GREY)
    return (zero.encode(x="z:Q") + zero.encode(y="z:Q") + points).properties(height=260)


def heatmap(train: pd.DataFrame):
    data = train.groupby(["flower", "weekday"])["units_sold"].mean().rename("Units").reset_index()
    base = alt.Chart(data).encode(
        x=alt.X("weekday:N", sort=WEEK, title=None, axis=alt.Axis(labelAngle=0, orient="top", labelExpr="slice(datum.label, 0, 3)")), y=alt.Y("flower:N", title=None))
    boxes = base.mark_rect(stroke="white", strokeWidth=2).encode(
        color=alt.Color("Units:Q", scale=alt.Scale(range=["#e3eefb", "#1b5fab"]), legend=None),
        tooltip=[alt.Tooltip("flower:N", title="Flower"), alt.Tooltip("weekday:N", title="Day"), alt.Tooltip("Units:Q", format=".0f", title="Average units")])
    words = base.mark_text(fontSize=11).encode(text=alt.Text("Units:Q", format=".0f"),
                                               color=alt.condition(alt.datum.Units > data["Units"].max() * 0.75, alt.value("white"), alt.value("#191919")))
    return (boxes + words).properties(height=340)


def actual_and_forecast(test: pd.DataFrame, model: str):
    top = float(max(test["units_sold"].max(), test[model].max()))
    points = alt.Chart(test[["flower", "date", "units_sold", model]].rename(columns={model: "forecast"})).mark_circle(size=28, opacity=0.4, color=BLUE).encode(
        x=alt.X("units_sold:Q", title="Really sold", axis=alt.Axis(grid=False)), y=alt.Y("forecast:Q", title="Forecast"),
        tooltip=[alt.Tooltip("flower:N", title="Flower"), alt.Tooltip("date:T", format="%d %b %Y", title="Day"), alt.Tooltip("units_sold:Q", format=".0f", title="Sold"), alt.Tooltip("forecast:Q", format=".0f", title="Forecast")])
    exact = alt.Chart(pd.DataFrame({"v": [0, top]})).mark_line(color=MUTED, strokeDash=[6, 4], strokeWidth=1.5).encode(x="v:Q", y="v:Q")
    return (points + exact).properties(height=300)


def error_by_flower(test: pd.DataFrame, model: str):
    data = pd.DataFrame([{"Flower": name, "Model": ess.score(d["units_sold"], d[model])["WAPE"], "Baseline": ess.score(d["units_sold"], d["sales_7_days_ago"])["WAPE"]}
                         for name, d in test.groupby("flower")])
    data = data.melt("Flower", var_name="Line", value_name="Error")
    order = data[data["Line"] == "Model"].sort_values("Error")["Flower"].tolist()
    base = alt.Chart(data).encode(y=alt.Y("Flower:N", sort=order, title=None, axis=alt.Axis(labelOverlap=False)), x=alt.X("Error:Q", title="Error as a share of sales (WAPE)", axis=alt.Axis(format="%", tickCount=5), scale=alt.Scale(domainMin=0)))
    return (base.mark_line(color=GREY, strokeWidth=2).encode(detail="Flower:N")
            + base.mark_circle(size=90, opacity=1).encode(color=colours(["Baseline", "Model"], [GREY, ORANGE]), tooltip=["Flower", "Line", alt.Tooltip("Error:Q", format=".0%")])).properties(height=340)


def history(daily: pd.DataFrame, test_from: pd.Timestamp):
    """All sales, with the training and the test period in different colours."""
    data = daily.assign(Line=(daily["date"] >= test_from).map({True: "Test", False: "Train"}))
    return alt.Chart(data).mark_line(strokeWidth=1.5).encode(
        x=alt.X("date:T", title=None, axis=alt.Axis(format="%b %Y", grid=False, tickCount=8)), y=alt.Y("units:Q", title="Units a day"),
        color=colours(["Train", "Test"], [BLUE, ORANGE]), tooltip=[alt.Tooltip("date:T", format="%a %d %b %Y", title="Day"), alt.Tooltip("units:Q", format=",.0f", title="Units")]).properties(height=230)


def risk_line(days: pd.DataFrame):
    """The model's score for one patient, evening by evening."""
    base = alt.Chart(days)
    line = base.mark_line(color=ORANGE, strokeWidth=2, point=alt.OverlayMarkDef(color=ORANGE, size=70)).encode(
        x=time_axis(len(days)), y=alt.Y("score:Q", title=None, axis=alt.Axis(format="%"), scale=alt.Scale(domain=[0, 1])),
        tooltip=[alt.Tooltip("date:T", format="%d %b %Y", title="Evening of"), alt.Tooltip("score:Q", format=".0%", title="Risk score")])
    rule = alt.Chart(pd.DataFrame({"score": [0.5]})).mark_rule(color=MUTED, strokeDash=[6, 4], strokeWidth=1.5).encode(y="score:Q")
    return (line + rule).properties(title="Risk score each evening", height=170)
