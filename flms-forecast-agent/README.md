# Project forecasting agent (FLMS use case)

An agent that checks every active project each night. It forecasts the final cost and the finish date, compares them
with the Project Manager's own forecast, and explains the difference. The PM forecast and the AI forecast are kept
apart, and both are later checked against the real final cost.

![Project page of the dashboard](outputs/dashboard.png)

## Problems and how this solves them

| # | Problem today | What the agent does | Where |
|---|---|---|---|
| 1 | PMs find out about overspending too late | Checks every project each night and forecasts the final cost | `agent.py`, Portfolio tab |
| 2 | Only the planned finish date is known | Predicts the finish date from real progress, through the activity dependencies | `model.py`, Project tab |
| 3 | Forecasts are made by hand in Excel | Made automatically, in about 15 seconds for all projects | `python agent.py` |
| 4 | Forecasts depend on each PM's judgement | The same model and rules run on every project; the rules are written in the code | `agent.py` |
| 5 | Risks have no link to cost or dates | Each risk becomes days and ₹, by pushing the delay through the plan | Risks and actions tab |
| 6 | The PM works out fixes alone | Suggests corrective actions; the PM accepts, edits or rejects each one | Risks and actions tab |
| 7 | Leadership has to chase PMs for status | Writes a red/amber/green summary for each BU head every week | Weekly summary tab, `outbox/` |
| 8 | "Why is Project X late?" needs digging | Ask in chat; the answer comes from that project's data | Ask tab, `chat.py` |
| 9 | AI numbers could mix with approved numbers | AI results are stored in a separate file; approved data is opened read-only | `store.py`, Data safety tab |
| 10 | Several client organisations use the system | One database per organisation; the user's login decides which one is opened | `store.py`, Data safety tab |

## Results

On completed projects that the AI never learned from, both forecasts were compared with the **real final cost**, at the
**same monthly checkpoints** where the PM made a forecast. The forecast error is |predicted − actual| / actual × 100.

| | Alpha (16 projects, 162 checkpoints) | Beta (17 projects, 153 checkpoints) |
|---|---|---|
| Budget as planned (no forecast) | 8.8% | 9.5% |
| EVM formula: AC + (BAC − EV) / CPI | 3.2% | 3.4% |
| PM forecast | 4.5% | 3.8% |
| **AI forecast** | **2.5%** | **3.0%** |
| AI closer than the PM | 73% of checkpoints | 60% of checkpoints |
| Finish date error, PM | 30 days | 28 days |
| **Finish date error, AI** | **13 days** | **11 days** |
| Real cost inside the AI's likely range (aim 80%) | 80% | 74% |

The AI is more accurate than the PM in both organisations, and much better on the finish date. It is only a little
better than the standard EVM formula on cost, so the EVM figure is shown next to it for comparison. The system never
assumes the AI is right.

## How the AI forecast works

**Option C: activity level, added up.** For each unfinished activity the model predicts two numbers:

- its final cost, as a multiple of its planned cost
- its duration, as a multiple of its planned duration

The costs are added up to milestones and then to the project. The dates are pushed through the dependencies, so a late
activity moves the finish date only if later work depends on it. This shows *which* milestone and activity cause the
overrun.

| | |
|---|---|
| Inputs | Type of work, planned cost and days, progress reported, money spent, days used, late start, the project's cost and schedule efficiency so far (CPI, SPI), how finished work went against its plan |
| Training data | Each completed project at each monthly checkpoint, using only what was known on that day (about 5,500 activity rows) |
| Models compared | Linear regression and gradient boosting, chosen on validation projects before testing |
| Split | By date: oldest 60% of completed projects to train, next 20% to choose the model, newest 20% to test |
| Range | From the AI's own errors on the validation projects, by project stage (early, middle, late) |
| Explanation | Plain facts from the data: overspending so far, late activities, the activities expected to cost more, history of similar work |
| Tonight's model | Trained again on all completed projects of that organisation only |

Spending, budget variance and timeline variance are plain calculations. Only the forecast uses machine learning.
No language model produces any number.

## PM forecast against AI forecast

| | PM forecast | AI forecast |
|---|---|---|
| Made by | The PM, by hand: spent + remaining cost + additional cost + delay cost | The agent, every night |
| Stored in | `approved.db`, table `pm_forecasts` | `ai.db`, table `project_forecasts` |
| Shown as | PM prediction | AI prediction, with a likely range and reasons |
| Checked against | The real final cost, at the same checkpoints | The real final cost, at the same checkpoints |

A PM can enter a new forecast in the **Enter PM forecast** tab.

## Run it

Needs Python 3.10 or newer.

```bash
cd flms-forecast-agent
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python generate_data.py            # makes the synthetic data for two organisations
python agent.py                    # the nightly run: train, test, forecast, summaries
streamlit run dashboard.py         # opens http://localhost:8501
python -m pytest -q                # 9 tests
```

Demo users (password `demo123`, for the demo only):

| User | Organisation | Role |
|---|---|---|
| `pm.alpha`, `pm.beta` | Alpha, Beta | PM: can enter forecasts and decide on actions for their own projects |
| `bu.alpha`, `bu.beta` | Alpha, Beta | BU head |
| `leader.alpha`, `leader.beta` | Alpha, Beta | Leadership |

To run the agent every night, schedule `python agent.py` with cron (Linux, macOS) or Task Scheduler (Windows).

## Data

All data is synthetic and made by `generate_data.py`, for two fictional organisations. Each has 90 projects, 5 milestones
and 15 activities per project, weekly spending and progress reports, monthly PM forecasts, risks, and approved baseline
revisions. Completed projects are the history the AI learns from; active projects are the ones it forecasts. Only facts
up to the agent's run date (18 Dec 2026) are stored for active projects.

Hidden factors decide how much each project slips, and development work slips most. The model is not told these
factors; it must find the pattern from history.

## Data safety

- **One folder per organisation:** `data/tenants/<organisation>/`. The folder comes from the login, and a bad name is refused.
- **`approved.db`** holds projects, baselines, costs, progress and PM forecasts. The agent opens it read-only.
- **`ai.db`** holds AI forecasts, risk impacts, suggestions, decisions, summaries and the activity log.
- **Baselines are locked** by database triggers. An approved change is a new version; the old one stays.
- **Each organisation's model learns only from its own projects.**
- **Passwords** are stored as salted PBKDF2 hashes.

## Design, as it would map to .NET and Angular

The code is in Python, but the parts match the planned .NET services:

| Planned component | Here |
|---|---|
| Project, milestone, activity and expenditure management | Tables in `approved.db` (`generate_data.py`) |
| PM forecasting | `pm_forecasts` table, Enter PM forecast tab |
| AI forecasting | `model.py` |
| Forecast comparison | `model.evaluate`, PM vs AI accuracy tab |
| Project monitoring | `agent.status`, Portfolio and Project tabs |
| AI insights, risk alerts | `agent.reasons`, `agent.risk_impacts`, `agent.actions` |
| Forecast snapshots | `project_forecasts`, `milestone_forecasts`, `activity_forecasts` in `ai.db` |

## Each person's contribution

| Person | Work |
|---|---|
| Arshad Kamran | Design, synthetic data, forecasting model, agent, dashboard, tests and report |

## One unresolved issue

**The data is synthetic.** The model beats the PM here, but the slips were generated by rules. With real projects,
the patterns may be weaker, and the AI must be compared with the PMs on the organisation's own history before anyone
relies on it. The range also needs checking: in Beta, 74% of real costs fell inside it, below the 80% aim.

## Other limits

- Status rules are fixed: delayed means more than 30 days late; at risk means more than 5% over budget or more than 10 days late.
- The effects of corrective actions are rough estimates from simple rules.
- Earlier points in the "last weeks" chart are recomputed with tonight's model, so they are not the forecasts made on those days.
- Summaries are saved as files; sending them by email is not built.
- Chat understands a fixed set of question types (cost, finish, risks, actions, portfolio).

## Files

```
flms-forecast-agent/
├── generate_data.py   # Synthetic data for two organisations
├── store.py           # Tenant folders, read-only access, login, locked baselines
├── model.py           # Features, models, forecast, evaluation
├── agent.py           # Nightly run: forecasts, risks, actions, summaries
├── chat.py            # Answers questions from the data
├── dashboard.py       # Web dashboard
├── charts.py          # Charts for the dashboard
├── outputs/           # Screenshot for this README
└── tests/             # Automated tests
```
