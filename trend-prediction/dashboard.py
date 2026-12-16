"""Dashboard for both use cases. Run: streamlit run dashboard.py"""

import altair as alt
import pandas as pd
import streamlit as st

import charts
import ess
import hss
import phi
from charts import BLUE, MUTED, ORANGE

st.set_page_config(page_title="HSS and ESS predictions", page_icon="📈", layout="wide")


@st.cache_resource(show_spinner="Cleaning data, encrypting PHI and training both models. About 10 seconds ...")
def trained():
    return hss.run(), ess.run()


@st.cache_data
def identity(token: str) -> dict:
    return phi.reveal(token, phi.load_key())


def card(title: str, caption: str = ""):
    box = st.container(border=True)
    box.markdown(f"**{title}**")
    if caption:
        box.caption(caption)
    return box


def trend_chart(days: pd.DataFrame, column: str, title: str, limit: float | None = None):
    """Daily values. The day after the prediction is orange, because the model did not see it."""
    x = charts.time_axis(len(days))
    low, high = days[column].min(), days[column].max()
    if limit is not None:
        low, high = min(low, limit), max(high, limit)
    y = alt.Y(f"{column}:Q", title=None, scale=alt.Scale(domain=[low - 1, high + 1]))
    base = alt.Chart(days)
    tip = [alt.Tooltip("date:T", format="%d %b %Y", title="Day"), alt.Tooltip(f"{column}:Q", format=".1f", title=title)]
    layers = [base.mark_line(color=BLUE, strokeWidth=2).encode(x=x, y=y),
              base.mark_circle(size=80, opacity=1).encode(x=x, y=y, tooltip=tip, color=alt.Color(
                  "when:N", scale=alt.Scale(domain=["Known", "Next day"], range=[BLUE, ORANGE]), legend=None))]
    if limit is not None:
        rule = alt.Chart(pd.DataFrame({"y": [limit], "label": [f"Limit {limit:g}"]}))
        layers += [rule.mark_rule(color=MUTED, strokeDash=[6, 4], strokeWidth=1.5).encode(y="y:Q"),
                   rule.mark_text(align="left", dx=4, dy=-8, color=MUTED).encode(x=alt.value(0), y="y:Q", text="label")]
    return alt.layer(*layers).properties(title=title, height=170)


def percent(x: float) -> str:
    return f"{x:.0%}"


h, e = trained()
model_h, model_e = h["main"], e["main"]
base_h, base_e = h["scores"]["Baseline: same as today"], e["scores"]["Baseline: same day last week"]
best_h, best_e = h["scores"][model_h], e["scores"][model_e]

st.title("Trends and prediction")
st.caption("HSS: which patients may be at risk tomorrow. ESS: how many flowers will sell tomorrow. Public Kaggle data, synthetic, no real patients or sales.")
overview, patients, flowers, own, scores, gaps, privacy = st.tabs(
    ["Overview", "HSS patients", "ESS flowers", "Add your own data", "Training and scores", "Data gaps", "PHI protection"])

# ---------- overview ----------
with overview:
    a, b, c, d = st.columns(4)
    a.metric("HSS: risk days caught", percent(best_h["Recall"]), f"baseline {percent(base_h['Recall'])}", delta_color="off", delta_arrow="off", border=True)
    b.metric("HSS: new risk caught a day early", best_h["New risk caught"], f"baseline {base_h['New risk caught']}", delta_color="off", delta_arrow="off", border=True)
    c.metric("ESS: average error", f"{best_e['MAE (units)']:.0f} units", f"baseline {base_e['MAE (units)']:.0f} units", delta_color="off", delta_arrow="off", border=True)
    d.metric("PHI encrypted before training", f"{len(pd.read_csv(phi.VAULT))} patients", f"{len(phi.PHI_COLUMNS) + 1} fields each", delta_color="off", delta_arrow="off", border=True)
    left, right = st.columns(2)
    with left:
        with card("HSS: patients at risk, by day", "Test days only. Flagged the evening before, compared with what really happened."):
            daily = h["test"].assign(flagged=(h["test"][model_h] >= 0.5).astype(int)).groupby("target_date")[["risk_next_day", "flagged"]].sum().reset_index()
            st.altair_chart(charts.two_lines(daily.rename(columns={"target_date": "date", "risk_next_day": "Really at risk", "flagged": "Flagged by the model"}), "Really at risk", "Flagged by the model"), width="stretch")
        with card("HSS: recall of each method", "Of all real risk days, how many were caught. Higher is better."):
            st.altair_chart(charts.methods({k: v["Recall"] for k, v in h["scores"].items()}, model_h, ".0%"), width="stretch")
    with right:
        with card("ESS: all flowers sold, by day", "Test days only. Dashed lines are flower-buying days, known in advance."):
            daily = e["test"].groupby("date")[["units_sold", model_e]].sum().reset_index().rename(columns={"units_sold": "Sold", model_e: "Forecast"})
            marks = [(day, name) for name, day in ess.EVENTS if daily["date"].min() <= pd.Timestamp(day) <= daily["date"].max()]
            st.altair_chart(charts.two_lines(daily, "Sold", "Forecast", marks=marks), width="stretch")
        with card("ESS: average error of each method, in units", "How far the forecast is from the real sale. Lower is better."):
            st.altair_chart(charts.methods({k: v["MAE (units)"] for k, v in e["scores"].items()}, model_e, ".1f"), width="stretch")

# ---------- HSS ----------
with patients:
    test, table = h["test"], h["table"]
    days = sorted(test["date"].unique())
    left, middle, right = st.columns([2, 2, 3], vertical_alignment="bottom")
    evening = pd.Timestamp(left.date_input("Evening of", pd.Timestamp("2025-02-24"), min_value=days[0], max_value=days[-1]))
    clinician = middle.toggle("Authorised clinician view", help="Decrypts the identity with the secret key. In real use this needs a login.")
    outcome = right.toggle("Show what really happened the next day", help="The model did not know this when it made the prediction.")

    today = test[test["date"] == evening].sort_values(model_h, ascending=False).reset_index(drop=True)
    flag = today[model_h] >= 0.5
    newcomers = int(table.loc[table["date"] == evening, "heart_rate_before"].isna().sum())
    a, b, c, d = st.columns(4)
    a.metric("Patients scored", len(today), border=True)
    b.metric("Flagged for review", int(flag.sum()), border=True)
    c.metric("Flagged early", int((flag & (today["risk_today"] == 0)).sum()), border=True,
             help="No limit crossed today, but the model expects risk tomorrow. The baseline can never do this.")
    d.metric("New patients, check by hand", newcomers, border=True, help="First day, so there is no history to compare with.")

    if today.empty:
        st.info("No patients can be scored for this day.")
    else:
        view = pd.DataFrame({
            "Patient": [f"{identity(t)['name']} ({identity(t)['patient_id']})" if clinician else t[:9] for t in today["token"]],
            "Risk tomorrow": today[model_h] * 100,
            "Flag": flag.map({True: "⚠ Review", False: "OK"}),
            "Today": today["risk_today"].map({1: "Over limit", 0: "Within limit"}),
            "SpO2": today["spo2"], "SpO2 change": today["spo2_change"],
            "Heart rate": today["heart_rate"], "HR change": today["heart_rate_change"],
            "BP": today["systolic_bp"], "BP change": today["systolic_bp_change"],
        })
        if outcome:
            view.insert(3, "Next day", today["risk_next_day"].map({1: "Risk", 0: "No risk"}))
        signed = st.column_config.NumberColumn(format="%+.1f", help="Compared with this patient's own earlier days (up to 7)")
        plain = st.column_config.NumberColumn(format="%.1f")
        with card("Patients, highest risk first", "Click the box at the left of a row to see that patient's trend."):
            picked = st.dataframe(
                view, hide_index=True, width="stretch", height=330, on_select="rerun", selection_mode="single-row", key=f"list-{evening.date()}",
                column_config={"Risk tomorrow": st.column_config.ProgressColumn(format="%.0f%%", min_value=0, max_value=100),
                               "SpO2": plain, "Heart rate": plain, "BP": plain, "SpO2 change": signed, "HR change": signed, "BP change": signed})
        early = today.index[flag & (today["risk_today"] == 0)]
        chosen = picked.selection.rows[0] if picked.selection.rows else int(early[0]) if len(early) else 0
        person = today.iloc[chosen]
        history = table[(table["token"] == person["token"]) & (table["date"] <= evening + pd.Timedelta(days=int(outcome)))].copy()
        history["when"] = (history["date"] > evening).map({True: "Next day", False: "Known"})

        with card(f"Trend of {view['Patient'].iloc[chosen]}"):
            says = "asks for a review" if person[model_h] >= 0.5 else "raises no flag"
            rule = "says risk" if person["risk_today"] else "says no risk"
            st.markdown(f"The model gives a risk score of **{person[model_h]:.0%}** and {says}. The baseline {rule}. "
                        f"What changed: {hss.what_changed(person)}.")
            if outcome:
                st.markdown(f"Next day (orange): **{'risk, a limit was crossed' if person['risk_next_day'] else 'no limit was crossed'}**.")
            one, two = st.columns(2)
            scored = h["test"][(h["test"]["token"] == person["token"]) & (h["test"]["date"] <= evening)].sort_values("date")
            two.altair_chart(charts.risk_line(scored[["date", model_h]].rename(columns={model_h: "score"})), width="stretch")
            three, four = st.columns(2)
            one.altair_chart(trend_chart(history, "spo2_min", "Lowest SpO2 of the day (%)", hss.SPO2_LIMIT), width="stretch")
            three.altair_chart(trend_chart(history, "heart_rate", "Average heart rate (bpm)"), width="stretch")
            four.altair_chart(trend_chart(history, "systolic_bp", "Average systolic BP (mmHg)"), width="stretch")
        with card("All patients of this evening", "Each point is one patient. Top left: oxygen is falling and heart rate is rising, so the risk is higher."):
            st.altair_chart(charts.patient_map(today, view["Patient"], today[model_h]), width="stretch")
    st.caption("A flag asks a clinician to review the patient. It is not a diagnosis. The score is for ranking and is not an exact medical probability.")

# ---------- ESS ----------
with flowers:
    test = e["test"]
    left, right = st.columns([2, 5], vertical_alignment="bottom")
    day = pd.Timestamp(left.date_input("Day to predict", pd.Timestamp("2025-05-11"), min_value=test["date"].min(), max_value=test["date"].max()))
    show_sold = right.toggle("Show what was really sold", value=True)
    rows = test[test["date"] == day].sort_values(model_e, ascending=False).reset_index(drop=True)
    near = [name for name in ess.EVENT_NAMES if rows[f"near {name}"].iloc[0] > 0]
    a, b, c, d = st.columns(4)
    a.metric("Day", rows["weekday"].iloc[0], border=True)
    b.metric("Event within 3 days", ", ".join(near) or "None", border=True)
    c.metric("Forecast, all flowers", f"{rows[model_e].sum():,.0f}", border=True)
    d.metric("Really sold" if show_sold else "Same day last week", f"{rows['units_sold' if show_sold else 'sales_7_days_ago'].sum():,.0f}", border=True)

    left, right = st.columns([3, 4])
    with left, card("Forecast for each flower (units)"):
        view = pd.DataFrame({"Flower": rows["flower"], "Last week": rows["sales_7_days_ago"], "7-day average": rows["average_7_days"], "Forecast": rows[model_e]})
        if show_sold:
            view["Sold"] = rows["units_sold"]
            view["Error"] = (rows["units_sold"] - rows[model_e]).abs()
        number = st.column_config.NumberColumn(format="%.0f")
        st.dataframe(view, hide_index=True, width="stretch", height=460, column_config={c: number for c in view.columns[1:]})
    with right:
        with card("Sold and forecast"):
            name = st.selectbox("Flower", sorted(test["flower"].unique()), index=sorted(test["flower"].unique()).index("Red rose"))
            line = test[test["flower"] == name].rename(columns={"units_sold": "Sold", model_e: "Forecast"})
            line = line.melt("date", ["Sold", "Forecast"], "Line", "Units")
            st.altair_chart(alt.Chart(line).mark_line(strokeWidth=2).encode(
                x=alt.X("date:T", title=None, axis=alt.Axis(format="%d %b", grid=False)), y=alt.Y("Units:Q", title=None),
                color=alt.Color("Line:N", scale=alt.Scale(domain=["Sold", "Forecast"], range=[BLUE, ORANGE]), legend=alt.Legend(orient="top", title=None)),
                tooltip=[alt.Tooltip("date:T", format="%a %d %b %Y", title="Day"), "Line", alt.Tooltip("Units:Q", format=".0f")]).properties(height=210), width="stretch")
        with card("What was sold and forecast on this day" if show_sold else "Forecast for this day"):
            names = ["Sold", "Forecast"] if show_sold else ["Forecast"]
            bars = rows.rename(columns={"units_sold": "Sold", model_e: "Forecast"}).melt("flower", names, "Line", "Units")
            st.altair_chart(alt.Chart(bars).mark_bar(cornerRadiusEnd=3).encode(
                x=alt.X("flower:N", sort=rows["flower"].tolist(), title=None, axis=alt.Axis(labelAngle=-35, labelOverlap=False)), xOffset=alt.XOffset("Line:N", sort=names), y=alt.Y("Units:Q", title=None),
                color=charts.colours(["Sold", "Forecast"], [BLUE, ORANGE]), tooltip=[alt.Tooltip("flower:N", title="Flower"), "Line", alt.Tooltip("Units:Q", format=".0f")]).properties(height=270), width="stretch")
    left, right = st.columns(2)
    with left, card("Average units by flower and weekday", "Training period. Darker means more sales."):
        st.altair_chart(charts.heatmap(e["train"]), width="stretch")
    with right, card("Error for each flower, model and baseline", "Further left is better. Flowers that sell rarely are harder to forecast."):
        st.altair_chart(charts.error_by_flower(test, model_e), width="stretch")
    st.caption(f"The average error is {best_e['MAE (units)']:.0f} units per flower per day, which is high. The manager should compare the forecast with stock before ordering.")

# ---------- scores ----------
with scores:
    st.subheader("How the data was split")
    st.caption("Older days teach the model, newer days test it. A random split would let the model see the future.")
    left, right = st.columns(2)
    for side, name, train, test, when, start in ((left, "HSS", h["train"], h["test"], "target_date", hss.VALIDATE_FROM), (right, "ESS", e["train"], e["test"], "date", ess.VALIDATE_FROM)):
        early, late = train[train[when] < start], train[train[when] >= start]
        parts = [(part, d[when].min(), d[when].max() + pd.Timedelta(days=1), len(d)) for part, d in (("Train", early), ("Validate", late), ("Test", test))]
        with side, card(f"{name}: {'patient-days' if name == 'HSS' else 'flower-days'}"):
            st.altair_chart(charts.split(parts), width="stretch")
    st.caption("Validate: these days chose the better model. After that, the models were trained again on Train and Validate together, and scored on Test.")
    with card("ESS: all sales, training and test period"):
        everything = pd.concat([e["train"], e["test"]]).groupby("date")["units_sold"].sum().rename("units").reset_index()
        st.altair_chart(charts.history(everything, ess.TEST_FROM), width="stretch")

    st.subheader("HSS: risk tomorrow, yes or no (classification)")
    a, b, c = st.columns(3)
    a.metric("Recall: real risk days caught", percent(best_h["Recall"]), f"baseline {percent(base_h['Recall'])}", delta_color="off", delta_arrow="off", border=True)
    b.metric("Precision: flags that were right", percent(best_h["Precision"]), f"baseline {percent(base_h['Precision'])}", delta_color="off", delta_arrow="off", border=True)
    c.metric("New risk caught a day early", best_h["New risk caught"], f"baseline {base_h['New risk caught']}", delta_color="off", delta_arrow="off", border=True)
    result = pd.DataFrame(h["scores"]).T.rename_axis("Method").reset_index()
    for column in ("Recall", "Precision", "Accuracy"):
        result[column] = result[column].map(percent)
    st.dataframe(result.astype(str), hide_index=True, width="stretch")
    st.caption(f"{len(h['train']):,} patient-days for training, {len(h['test']):,} newer ones for testing. {model_h} was chosen on a validation period, before testing.")

    with card("Which mistake is worse? Move the flag limit", "A lower limit misses fewer patients but raises more false alarms. Clinicians should choose this."):
        limit = st.slider("Flag a patient when the score is at least", 0.10, 0.90, 0.50, 0.05)
        moved = hss.score(h["test"]["risk_next_day"], (h["test"][model_h] >= limit).astype(int))
        a, b, c, d = st.columns(4)
        a.metric("Risk days caught", moved["Caught (TP)"])
        b.metric("Risk days missed", moved["Missed (FN)"])
        c.metric("False alarms", moved["False alarms (FP)"])
        d.metric("Recall / precision", f"{percent(moved['Recall'])} / {percent(moved['Precision'])}")
        left, right = st.columns(2)
        left.markdown("**Right and wrong answers at this limit**")
        left.altair_chart(charts.confusion(moved), width="stretch")
        right.markdown("**Recall and precision at every limit**")
        right.altair_chart(charts.limit_curve(h["test"]["risk_next_day"], h["test"][model_h], limit), width="stretch")
    left, right = st.columns(2)
    with left, card("How well the score separates the two groups", "Good: blue is on the right, grey is on the left. The dashed line is the flag limit."):
        st.altair_chart(charts.score_spread(h["test"]["risk_next_day"], h["test"][model_h], limit), width="stretch")
    with right, card("Which inputs matter most", "How much the model's ranking (AUC) gets worse when one input is shuffled."):
        st.altair_chart(charts.importance(h["important"]), width="stretch")

    st.subheader("ESS: units sold tomorrow (regression)")
    a, b = st.columns(2)
    a.metric("MAE: average error in units", f"{best_e['MAE (units)']:.1f}", f"baseline {base_e['MAE (units)']:.1f}", delta_color="off", delta_arrow="off", border=True)
    b.metric("WAPE: error as a share of sales", f"{best_e['WAPE']:.1%}", f"baseline {base_e['WAPE']:.1%}", delta_color="off", delta_arrow="off", border=True)
    result = pd.DataFrame(e["scores"]).T.rename_axis("Method").reset_index()
    result["MAE (units)"], result["WAPE"] = result["MAE (units)"].map("{:.1f}".format), result["WAPE"].map("{:.1%}".format)
    st.dataframe(result, hide_index=True, width="stretch")
    st.caption(f"{len(e['train']):,} flower-days for training, {len(e['test']):,} newer ones for testing. {model_e} was chosen on a validation period, before testing.")
    left, right = st.columns(2)
    with left, card("Really sold and forecast, every test row", "On the dashed line the forecast is exact. Below the line it is too low, which happens on very busy days."):
        st.altair_chart(charts.actual_and_forecast(e["test"], model_e), width="stretch")
    with right:
        for label, part in (*e["split"].items(), ("Whole weeks", e["weekly"])):
            with card(f"Error (WAPE): {label.lower()}"):
                st.altair_chart(charts.methods({"Baseline": part["baseline"], model_e: part["model"]}, model_e, ".0%", 70), width="stretch")

# ---------- gaps ----------
with gaps:
    st.caption("A count of 0 means the check ran and found nothing.")
    for title, found in (("HSS", h["gaps"]), ("ESS", e["gaps"])):
        with card(title):
            st.dataframe(pd.DataFrame([(a, int(b), c) for a, b, c in found], columns=["Gap", "Count", "What we did"]), hide_index=True, width="stretch",
                         column_config={"Count": st.column_config.NumberColumn(format="localized")})
    st.warning("**Unresolved issue:** this is simulated ICU data with a reading every 15 minutes. We do not know if the model works for patients at home with three readings a day.")

# ---------- PHI ----------
with privacy:
    st.markdown("Identity is encrypted **before** training. The model gets a token and the vitals, nothing else.")
    vault = pd.read_csv(phi.VAULT)
    token = st.selectbox("Example patient", vault["token"].head(20))
    stored, person = vault.set_index("token").loc[token], identity(token)
    left, right = st.columns([3, 2])
    with left, card("One patient, before and after encryption", "The names are made up, because the Kaggle file has none."):
        st.dataframe(pd.DataFrame([{"Field": f.replace("_", " ").capitalize(), "Original": person[f], "Stored as": stored[f]} for f in ["patient_id"] + phi.PHI_COLUMNS]),
                     hide_index=True, width="stretch")
    with right, card("What the model receives"):
        seen = h["table"][h["table"]["token"] == token].tail(3)[["token", "date", "spo2", "heart_rate", "systolic_bp"]]
        st.dataframe(seen.assign(date=seen["date"].dt.strftime("%d %b %Y")).round(1), hide_index=True, width="stretch")
    with card("How it is protected"):
        st.markdown(f"""
- **Encryption:** AES-256-GCM. The same value gives a different result each time, and any change to it is detected.
- **Token:** HMAC-SHA256 of the patient ID. It keeps one patient's days together but cannot be turned back without the key.
- **Key:** kept in `secret.key` on this computer, never in the repository.
- **Check:** training stops if a name, phone, birth date, address, age or patient ID reaches the model table.
- **Covered:** {len(vault)} patients, {len(phi.PHI_COLUMNS) + 1} fields each.
- **Not encrypted:** vitals and dates, because the model needs them as numbers and in order. With real patients, dates also need protection.
""")

# ---------- own data ----------
HSS_COLUMNS = ["patient_id", "timestamp"] + hss.VITALS
ESS_COLUMNS = ["sale_date", "flower", "quantity", "unit_price"]


@st.cache_data
def hss_example() -> pd.DataFrame:
    """Two made-up patients, three readings a day. One slowly gets worse."""
    rows = []
    for patient, drop in (("MY-PATIENT-1", 0.55), ("MY-PATIENT-2", 0.0)):
        for d in range(6):
            for n, hour in enumerate((8, 14, 20)):
                rows.append([patient, pd.Timestamp(2026, 12, 10 + d, hour), 78 + d * drop * 5 + n, 122.0 + n, round(96.8 - d * drop - n * 0.3, 1)])
    return pd.DataFrame(rows, columns=HSS_COLUMNS)


@st.cache_data
def ess_example() -> pd.DataFrame:
    """The last five weeks of two flowers from the Kaggle file. The model was not trained on these days."""
    sales, _ = ess.clean(pd.read_csv(ess.HERE / "data" / "ess_flower_sales.csv"))
    sales = sales[sales["flower"].isin(["Carnation", "Lily"]) & (sales["date"] > sales["date"].max() - pd.Timedelta(days=35))]
    daily = sales.groupby(["flower", "date"]).agg(quantity=("quantity", "sum"), unit_price=("unit_price", "mean")).round(2).reset_index()
    return daily.rename(columns={"date": "sale_date"})[ESS_COLUMNS]


def own_data(name: str, example: pd.DataFrame, time_column: str) -> pd.DataFrame | None:
    """Typed table or uploaded CSV, both with the same columns."""
    how = st.radio("How do you want to give the data?", ["Type it in a table", "Upload a CSV file"], horizontal=True, key=f"{name}-how")
    if how == "Type it in a table":
        st.caption("Click a cell to change it. Use the last empty row to add more.")
        kind = st.column_config.DatetimeColumn(format="DD MMM YYYY, HH:mm") if name == "hss" else st.column_config.DateColumn(format="DD MMM YYYY")
        return st.data_editor(example, num_rows="dynamic", hide_index=True, width="stretch", height=330, key=f"{name}-table", column_config={time_column: kind})
    st.download_button("Download an example CSV", example.to_csv(index=False), f"{name}_example.csv", "text/csv", key=f"{name}-example")
    file = st.file_uploader("CSV with the columns " + ", ".join(example.columns), type="csv", key=f"{name}-file")
    if not file:
        return None
    try:
        data = pd.read_csv(file)
    except (ValueError, UnicodeDecodeError) as error:
        st.error(f"This file could not be read: {error}")
        return None
    missing = [c for c in example.columns if c not in data.columns]
    if missing:
        st.error("The file has no column named: " + ", ".join(missing))
        return None
    return data[list(example.columns)]


def problems(found: list) -> None:
    seen = [f"{name}: {count}. {action}" for name, count, action in found if count]
    if seen:
        st.warning("Problems found in your data:\n\n- " + "\n- ".join(seen))


with own:
    use = st.segmented_control("Use case", ["HSS patients", "ESS flowers"], default="HSS patients") or "HSS patients"
    left, right = st.columns([1, 1])
    if use == "HSS patients":
        with left, card("Your readings", "Use made-up or approved data only. It is not saved. The patient ID is replaced by a token before scoring."):
            data = own_data("hss", hss_example(), "timestamp")
        with right, card("Prediction for the day after each patient's last reading"):
            if data is None or data.dropna(how="all").empty:
                st.info("Add readings to see a prediction.")
            else:
                latest, table, found = hss.predict_own(data, h["model"])
                problems(found)
                for r in latest.itertuples():
                    if pd.isna(r.score):
                        st.markdown(f"**{r.patient}**: not enough data. At least two days with all three vitals are needed. Check by hand.")
                        continue
                    st.progress(float(r.score), f"**{r.patient}** for {r.target_date:%d %b %Y}: score {r.score:.0%}, **{'⚠ review' if r.score >= 0.5 else 'no flag'}**. Baseline: {'risk' if r.risk_today else 'no risk'}.")
                    if r.score >= 0.5:
                        st.caption(f"What changed: {hss.what_changed(pd.Series(r._asdict()))}.")
                if len(latest):
                    names = latest.set_index("token")["patient"]
                    who = st.selectbox("Show trend of", names.index, format_func=names.get)
                    lines = table[table["token"] == who].assign(when="Known")
                    st.altair_chart(trend_chart(lines, "spo2_min", "Lowest SpO2 of the day (%)", hss.SPO2_LIMIT), width="stretch")
                    one, two = st.columns(2)
                    one.altair_chart(trend_chart(lines, "heart_rate", "Average heart rate (bpm)"), width="stretch")
                    two.altair_chart(trend_chart(lines, "systolic_bp", "Average systolic BP (mmHg)"), width="stretch")
                st.caption("The model was trained on 96 readings a day. With only a few readings a day the score is less reliable.")
    else:
        with left, card("Your sales", "At least 28 days for each flower. It is not saved. The example is the last five weeks of the Kaggle data."):
            data = own_data("ess", ess_example(), "sale_date")
        with right, card("Forecast for the day after the last sale"):
            if data is None or data.dropna(how="all").empty:
                st.info("Add sales to see a forecast.")
            else:
                latest, history, found = ess.predict_own(data, e["model"])
                problems(found)
                if latest.empty:
                    st.info("No usable sales in this data.")
                for r in latest.itertuples():
                    if pd.isna(r.forecast):
                        st.markdown(f"**{r.flower}**: not enough data, 28 days are needed.")
                        continue
                    a, b = st.columns(2)
                    a.metric(f"{r.flower}, {r.date:%a %d %b %Y}", f"{r.forecast:.0f} units")
                    b.metric("Baseline: same day last week", f"{r.sales_7_days_ago:.0f} units")
                    if r.flower not in set(e["train"]["flower"]):
                        st.caption("The model has never seen this flower, so it uses only the recent sales.")
                if not history.empty:
                    name = st.selectbox("Show sales of", sorted(history["flower"].unique()))
                    past = history[history["flower"] == name][["date", "units_sold"]].rename(columns={"units_sold": "Units"}).assign(Line="Sold")
                    future = latest[(latest["flower"] == name) & latest["forecast"].notna()][["date", "forecast"]].rename(columns={"forecast": "Units"}).assign(Line="Forecast")
                    both = alt.Chart(pd.concat([past, future])).encode(
                        x=charts.time_axis(), y=alt.Y("Units:Q", title="Units"), color=charts.colours(["Sold", "Forecast"], [BLUE, ORANGE]),
                        tooltip=["Line", alt.Tooltip("date:T", format="%a %d %b %Y", title="Day"), alt.Tooltip("Units:Q", format=".0f")])
                    st.altair_chart((both.mark_line(strokeWidth=2) + both.mark_circle(size=70, opacity=1)).properties(height=240), width="stretch")
                st.caption("The model learned from a shop where sales jump a lot, so it trusts recent sales only partly. For a shop with steady sales the forecast can be too low. Then train it on that shop's own data.")
                st.caption("Event dates are known to the model only for 2024 and 2025. For other years it uses weekday and recent sales.")
