# Day 4: Agentic AI Forecasting (HSS + ESS)

One Forecasting Agent. The LLM reads the request, chooses Python tools, checks each result and decides the next step.
The numbers come from scikit-learn models, never from the LLM.

| Use case | Predicts | Baseline | ML model |
|---|---|---|---|
| HSS, patient monitoring | `risk_next_day` (1 = SpO2 < 92 or systolic BP >= 160) | Same risk as today | Logistic Regression |
| ESS, flower demand | Next-day `units_sold` | Same day last week | Linear Regression, one per flower |

## Run

```bash
python3 -m venv .venv                          # first time only
.venv/bin/pip install -r requirements.txt      # first time only
# .env must contain GROQ_API_KEY=your-key

.venv/bin/python main.py        # terminal: one agent, both use cases
.venv/bin/python main.py hss    # http://127.0.0.1:8003
.venv/bin/python main.py ess    # http://127.0.0.1:8004  (use a second terminal)
```

The HSS CSV is not in Git, because it is encrypted with a private key. It is created with your own key the first time
you run the program. The ESS CSV is included, and is created if missing. "Tomorrow" is the day after the last date in the CSV.
For fresh dates, run `.venv/bin/python generate_data.py`. The scores below will then change a little.

## How it works

```text
question -> hide patient IDs -> LLM picks a tool -> Python runs it -> LLM reads the result
                                      ^                                    |
                                      +------------ next step -------------+
         -> check every number against the tool results -> restore IDs -> answer + table
```

| File | Job |
|---|---|
| `main.py` | Agent, rules, session memory, safety checks, terminal and web page |
| `hss_tools.py` | 5 HSS tools: load, features, baseline, predict, evaluate |
| `ess_tools.py` | 5 ESS tools: load, features, baseline, predict, evaluate |
| `generate_data.py` | Synthetic CSV data and PHI encryption |

LLM: `openai/gpt-oss-120b` on Groq, through the OpenAI Agents SDK.

## Baseline and model scores, side by side

Data generated on 2026-12-16. Baseline and model are scored on the same rows, and all test days come after the training days.

**HSS: last 21 days, 817 rows**

| Score | Baseline | Logistic Regression | Better |
|---|---|---|---|
| Accuracy | **0.928** | 0.913 | Baseline |
| Precision | **0.765** | 0.642 | Baseline |
| Recall | 0.746 | **0.943** | Model |
| F1 | 0.755 | **0.764** | Model, slightly |
| Risk days missed | 31 | **7** | Model |
| False alarms | **28** | 64 | Baseline |

The model misses far fewer at-risk days but raises more false alarms. For a list that a clinician reviews, a missed
patient usually costs more than an extra check.

**ESS: all flowers**

| Test | Score | Baseline | Linear Regression |
|---|---|---|---|
| Last 28 days (138 rows) | MAE | 7.24 units | **3.94 units** |
| | WAPE | 12.1% | **6.6%** |
| One-week rolling (35 rows) | MAE | 7.34 units | **3.72 units** |
| | WAPE | 12.1% | **6.1%** |

Rolling means: for each of the last 7 days, retrain on the days before it, then predict that day.

## Final output table (for 2026-12-17)

| Flower | Baseline | Model | Stock needed, with safety |
|---|---|---|---|
| Lily | 57 | 37 | 40 |
| Marigold | 74 | 72 | 84 |
| Orchid | 26 | 23 | 27 |
| Rose (promotion tomorrow) | 88 | 122 | 133 |
| Tulip | 36 | 34 | 39 |

| Patient | Baseline | Model | Probability | Action |
|---|---|---|---|---|
| PT-004 | 1 | 1 | 99% | Clinical review |
| PT-034 | 1 | 1 | 99% | Clinical review |
| PT-035 | 1 | 1 | 98% | Clinical review |
| PT-029 | 1 | 1 | 98% | Clinical review |
| PT-039 | 1 | 1 | 97% | Clinical review |
| PT-033 | 1 | 1 | 95% | Clinical review |
| PT-015 | 1 | 1 | 95% | Clinical review |
| PT-012 | 0 | 1 | 55% | Clinical review (only the model caught this) |

## Data gaps and how they are handled

The gaps were planted on purpose.

| Data | Gap | Count | Handling |
|---|---|---|---|
| HSS | Duplicate readings | 40 | Removed |
| HSS | Impossible SpO2 (0) | 30 | Value ignored, other vitals kept |
| HSS | Impossible systolic BP (400) | 30 | Value ignored, other vitals kept |
| HSS | Patient-days with no readings | 61 | Skipped, never guessed |
| ESS | Duplicate rows | 20 | Removed |
| ESS | Negative sales | 15 | Replaced with the same weekday last week |
| ESS | Missing days | 25 | Filled with the same weekday last week |

Filled ESS days are used only as history. They are never used to train or score a forecast.

## PHI protection (HSS)

- Patient and device IDs are encrypted (Fernet) before the CSV is saved, so before any training.
- The model trains on a patient code, vitals and age. Vitals are not encrypted, because a model cannot learn from encrypted values.
- The LLM sees codes such as `PX226897`, plus the vitals in the reasons. Real IDs are restored only on the local screen.
- The key is `PHI_KEY` in `.env`, created automatically. Delete `data/hss` if you lose the key, and the data is made again.

## Synthetic data assumptions

- HSS: 40 patients, 90 days, 3 readings a day. Some patients get worse over 4 to 7 days and then recover.
- ESS: 5 flowers, 700 days. Weekends, seasons, festivals and promotions raise demand, and sales cannot exceed stock.
- Tomorrow's promotion and price are treated as known, because the shop plans them in advance.

## Team contribution

| Name | Contribution |
|---|---|
| _to be filled in_ | |

## One unresolved issue

**Sales are not true demand.** On 153 flower-days the stock sold out, so real demand may have been higher than the
recorded sales. The model learns from those low numbers and may under-forecast on the busiest days. Fixing this needs
data on lost sales.

## Limits

- The data is synthetic, so the scores say nothing about real patients or real shops.
- The agent does not diagnose, suggest treatment or place orders.
- The number check confirms that a number came from a tool, not that the sentence around it is right. Trust the table first.
- The web pages have no login and share one session per port. Use them only for a local demo.
