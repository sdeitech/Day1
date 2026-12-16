"""Run both use cases and write every result into outputs/."""

from pathlib import Path

import matplotlib
import pandas as pd

import ess
import hss

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

OUT = Path(__file__).parent / "outputs"
BLUE, ORANGE, INK, MUTED, GRID = "#257de0", "#f47230", "#191919", "#666666", "#e6e6e6"


def percent(x: float) -> str:
    return f"{x:.0%}"


def nice(day: pd.Timestamp) -> str:
    return f"{day.day} {day:%b %Y}"


def table(header: list, rows: list) -> str:
    lines = [header, ["---"] * len(header)] + [[str(c) for c in row] for row in rows]
    return "\n".join("| " + " | ".join(line) + " |" for line in lines) + "\n"


def axes(title: str, subtitle: str):
    figure, ax = plt.subplots(figsize=(9, 4.2), dpi=130)
    figure.subplots_adjust(top=0.82, left=0.08, right=0.88)
    figure.text(0.08, 0.93, title, fontsize=13, color=INK, weight="bold")
    figure.text(0.08, 0.87, subtitle, fontsize=10, color=MUTED)
    ax.spines[:].set_visible(False)
    ax.grid(axis="y", color=GRID, linewidth=1)
    ax.set_axisbelow(True)
    ax.tick_params(colors=MUTED, length=0)
    return figure, ax


def hss_chart(result: dict) -> None:
    """One patient the baseline missed and the model flagged."""
    test, main = result["test"], result["main"]
    hit = test[(test["risk_today"] == 0) & (test["risk_next_day"] == 1) & (test[main] >= 0.5)]
    history = test.groupby("token")["date"].transform("rank")
    row = hit.assign(days=history[hit.index]).sort_values(["days", main], ascending=False).iloc[0]
    days = pd.concat([result["train"], test])
    days = days[(days["token"] == row["token"]) & (days["date"] <= row["target_date"])].sort_values("date")
    figure, ax = axes("The model warned one day before the limit was crossed", f"Patient {row['token'][:7]}, lowest SpO2 each day (%)")
    ax.axhline(hss.SPO2_LIMIT, color=MUTED, linestyle=(0, (6, 4)), linewidth=1.5)
    ax.text(1.01, hss.SPO2_LIMIT, "Limit 92", transform=ax.get_yaxis_transform(), va="center", color=MUTED)
    ax.plot(days["date"], days["spo2_min"], color=BLUE, linewidth=2, marker="o", markersize=7, markeredgecolor="white", markeredgewidth=1.5)
    flagged = days[days["date"] == row["date"]].iloc[0]
    ax.annotate("Model flags here", (flagged["date"], flagged["spo2_min"]), xytext=(0, 22), textcoords="offset points",
                ha="center", color=INK, arrowprops={"arrowstyle": "-", "color": MUTED})
    ax.set_xticks(days["date"], [f"{d.day} {d:%b}" for d in days["date"]])
    ax.margins(y=0.25)
    figure.savefig(OUT / "hss_trend.png")
    plt.close(figure)


def ess_chart(result: dict) -> None:
    day = result["final"].groupby("date")[["sold", "forecast"]].sum()
    figure, ax = axes("The forecast follows weekends and Mother's Day, but not every spike", "All flowers, units per day, test period")
    for column, color, label in (("sold", BLUE, "Sold"), ("forecast", ORANGE, "Forecast")):
        ax.plot(day.index, day[column], color=color, linewidth=2, label=label)
    ax.legend(frameon=False, labelcolor=MUTED, loc="upper left", ncols=2)
    ax.set_ylim(0)
    ax.xaxis.set_major_formatter(matplotlib.dates.DateFormatter("%d %b"))
    figure.savefig(OUT / "ess_forecast.png")
    plt.close(figure)


def write_results(h: dict, e: dict) -> None:
    base, model = h["scores"]["Baseline: same as today"], h["scores"][h["main"]]
    ebase, emodel = e["scores"]["Baseline: same day last week"], e["scores"][e["main"]]
    mix = h["test"]["risk_next_day"].mean()
    names = {"spo2": "SpO2 today", "spo2_min": "lowest SpO2 today", "spo2_change": "change in SpO2", "spo2_before": "SpO2 on earlier days",
             "risk_today": "risk today", "systolic_bp": "BP today", "systolic_bp_max": "highest BP today", "systolic_bp_before": "BP on earlier days",
             "systolic_bp_change": "change in BP", "heart_rate": "heart rate today", "heart_rate_before": "heart rate on earlier days",
             "heart_rate_change": "change in heart rate"}
    flags = h["final"][h["final"]["target_date"] == h["final"]["target_date"].min()].head(6)
    sample = e["final"][e["final"]["date"] == pd.Timestamp("2025-05-10")]

    text = f"""# Results

This file is written by `python run_all.py`. Do not edit it by hand.

## 1. Scores, baseline and model side by side

### HSS: risk tomorrow, yes or no

Trained on {len(h['train']):,} patient-days before {nice(hss.TEST_FROM)}. Tested on {len(h['test']):,} patient-days from that date.

""" + table(["Method", "Caught (TP)", "False alarms (FP)", "Missed (FN)", "Correct no-risk (TN)", "Recall", "Precision", "Accuracy", "New risk caught"],
            [[k + (" (chosen)" if k == h["main"] else "")] + [percent(v[c]) if c in ("Recall", "Precision", "Accuracy") else v[c] for c in
              ("Caught (TP)", "False alarms (FP)", "Missed (FN)", "Correct no-risk (TN)", "Recall", "Precision", "Accuracy", "New risk caught")]
             for k, v in h["scores"].items()]) + f"""
- **Recall** is the main measure: of all real risk days, how many did we catch?
- The model missed {model['Missed (FN)']} risk days, the baseline missed {base['Missed (FN)']}. False alarms: {model['False alarms (FP)']} against {base['False alarms (FP)']}.
- **New risk** means fine today, at risk tomorrow. The baseline can never catch these. The model caught {model['New risk caught']}.
- Accuracy alone misleads: always saying "no risk" would score {percent(1 - mix)} and catch nobody.
- Only on patients never seen in training ({h['unseen_rows']:,} patient-days): recall {percent(h['unseen']['Recall'])}, precision {percent(h['unseen']['Precision'])}.
- What the model relies on most: {", ".join(names[f] for f in h['important'].index[:4])}.

What happens if the flag limit is moved (a clinician should choose this):

""" + table(["Flag when probability is at least", "Caught", "Missed", "False alarms", "Recall", "Precision"],
            [[t, v["Caught (TP)"], v["Missed (FN)"], v["False alarms (FP)"], percent(v["Recall"]), percent(v["Precision"])] for t, v in h["limits"].items()]) + f"""
![One patient, flagged a day early](hss_trend.png)

### ESS: units sold tomorrow

Trained on {len(e['train']):,} flower-days before {nice(ess.TEST_FROM)}. Tested on {len(e['test']):,} flower-days from that date.

""" + table(["Method", "MAE (units)", "WAPE"], [[k + (" (chosen)" if k == e["main"] else ""), f"{v['MAE (units)']:.1f}", f"{v['WAPE']:.1%}"] for k, v in e["scores"].items()]) + f"""
- The model cut the average error by {percent(1 - emodel['MAE (units)'] / ebase['MAE (units)'])}.
- **A WAPE of {percent(emodel['WAPE'])} is still high.** For one flower on one day this is not accurate enough to order from without a person checking.
- Adding up the daily forecasts over a week, WAPE is {percent(e['weekly']['model'])}, against {percent(e['weekly']['baseline'])} for the baseline. Daily ups and downs cancel out. This is still made of one-day-ahead forecasts, not a week-ahead forecast.
- Near events, WAPE is {percent(e['split']['Event days']['model'])} (baseline {percent(e['split']['Event days']['baseline'])}). On normal days it is {percent(e['split']['Normal days']['model'])} (baseline {percent(e['split']['Normal days']['baseline'])}).

![Sold and forecast units](ess_forecast.png)

### How the model was chosen

Both models were compared on the last part of the training period, before the test days were used.

""" + table(["Use case", "Compared by", "Simple model", "Random forest", "Chosen"],
            [["HSS", "Recall, higher is better", *[percent(v) for v in h["validation"].values()], h["main"]],
             ["ESS", "MAE, lower is better", *[f"{v:.1f}" for v in e["validation"].values()], e["main"]]]) + """
The simple model is logistic regression for HSS and linear regression for ESS.

## 2. Final output tables

Full tables: [hss_final_table.csv](hss_final_table.csv) and [ess_final_table.csv](ess_final_table.csv).

""" + f"**HSS**, highest-risk patients for {nice(flags['target_date'].iloc[0])}. The token replaces the patient's identity.\n\n" + table(
        ["Patient token", "SpO2", "Change", "Heart rate", "Probability", "Flag", "What changed", "What really happened"],
        [[r.token[:9], f"{r.spo2:.1f}", f"{r.spo2_change:+.1f}", f"{r.heart_rate:.0f}", percent(r.probability), r.flag, r.what_changed, "Risk" if r.risk_next_day else "No risk"] for r in flags.itertuples()]) + f"""
A flag asks a clinician to review the patient. It is not a diagnosis.

**ESS**, forecast for {sample['weekday'].iloc[0]} {nice(sample['date'].iloc[0])}, the day before Mother's Day:

""" + table(["Flower", "Same day last week", "Forecast", "Really sold", "Error"], [[r.flower, r.baseline, r.forecast, r.sold, r.error] for r in sample.itertuples()]) + """
## 3. Data gaps and how they were handled

A count of 0 means the check ran and found nothing.

""" + "**HSS**\n\n" + table(["Gap", "Count", "What we did"], [[a, f"{b:,}", c] for a, b, c in h["gaps"]]) + "\n**ESS**\n\n" + table(
        ["Gap", "Count", "What we did"], [[a, f"{b:,}", c] for a, b, c in e["gaps"]])
    (OUT / "RESULTS.md").write_text(text, encoding="utf-8")


def main():
    OUT.mkdir(exist_ok=True)
    print("HSS: cleaning, encrypting PHI, training ...")
    h = hss.run()
    print("ESS: cleaning, training ...")
    e = ess.run()
    h["final"].to_csv(OUT / "hss_final_table.csv", index=False)
    e["final"].to_csv(OUT / "ess_final_table.csv", index=False)
    hss_chart(h)
    ess_chart(e)
    write_results(h, e)
    for name, v in h["scores"].items():
        print(f"  HSS  {name:30} recall {v['Recall']:.0%}  precision {v['Precision']:.0%}  new risk {v['New risk caught']}")
    for name, v in e["scores"].items():
        print(f"  ESS  {name:30} MAE {v['MAE (units)']:.1f}  WAPE {v['WAPE']:.1%}")
    print("Done. Open outputs/RESULTS.md")


if __name__ == "__main__":
    main()
