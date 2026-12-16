# Day 3: Trends and prediction, HSS and ESS

Two small models that learn from past records to prepare for tomorrow.

| Use case | Question | Who uses the answer |
|---|---|---|
| **HSS** | Which patients may cross a risk limit tomorrow? | A clinician, who reviews flagged patients first |
| **ESS** | How many of each flower will sell tomorrow? | The shop manager, who decides the order |

## Results in short

| | Baseline | Our model |
|---|---|---|
| **HSS** recall (real risk days caught) | 80% | **91%** |
| **HSS** precision (flags that were right) | 75% | **77%** |
| **HSS** new risk caught (fine today, at risk tomorrow) | 0 of 76 | **48 of 76** |
| **ESS** average error (MAE) | 74.0 units | **54.0 units** |
| **ESS** error as a share of sales (WAPE) | 89.3% | **65.2%** |

The HSS model is clearly better than the baseline. The ESS model is better too, but its error is still high, so a
person must check the forecast before ordering.

![Dashboard overview](outputs/dashboard.png)

## What to submit, and where it is

| Asked for | Where |
|---|---|
| Code that runs | This folder, `python run_all.py` |
| Baseline and model scores, side by side | [outputs/RESULTS.md](outputs/RESULTS.md), section 1 |
| Final output table | [RESULTS.md](outputs/RESULTS.md) section 2, [HSS table](outputs/hss_final_table.csv), [ESS table](outputs/ess_final_table.csv) |
| Data gaps and how we handled them | [RESULTS.md](outputs/RESULTS.md), section 3 |
| Each person's contribution | Below |
| One unresolved issue | Below |
| PHI encrypted before training | [phi.py](phi.py), result in [hss_phi_encrypted.csv](outputs/hss_phi_encrypted.csv) |

## Run

Needs Python 3.10 or newer.

```bash
cd trend-prediction
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python run_all.py                # trains, tests and writes outputs/
python -m pytest -q              # runs the tests
```

To open the dashboard:

```bash
streamlit run dashboard.py       # opens http://localhost:8501
```

| Tab | What it shows |
|---|---|
| Overview | Main scores, and prediction against reality for each test day |
| HSS patients | Patients ranked by risk, with the trend and score history of each one |
| ESS flowers | Forecast for each flower, weekday pattern, error for each flower |
| Add your own data | Type readings or sales in a table, or upload a CSV, and get a prediction. Nothing is saved |
| Training and scores | Data split, confusion matrix, recall and precision at every flag limit, most important inputs, forecast against real sales |
| Data gaps | Every gap, its count and what we did |
| PHI protection | One patient before and after encryption, and what the model receives |

Your own HSS data needs at least two days for each patient. Your own ESS data needs at least 28 days for each flower.

The data is already in `data/`. To download it again from Kaggle, run `python download_data.py`. No login is needed.

## Data

| Use case | Kaggle dataset | Size | Licence |
|---|---|---|---|
| HSS | [ICU Patient Vitals Monitoring](https://www.kaggle.com/datasets/pallachetanareddy/icu-patient-vitals-monitoring-dataset) | 500 patients, 383,540 readings, 1 Jan to 13 Mar 2025 | CC0 |
| ESS | [Flower Retail Sales and Analytics](https://www.kaggle.com/datasets/windyrain789/flower-retail-sales-and-analytics-dataset) | 12 flowers, 12,401 sales, 1 Jan 2024 to 31 May 2025 | CC0 |

Both are synthetic. They contain no real patients or sales. The HSS file has no names, so we generated made-up names,
phones, birth dates and addresses to show the encryption step.

We also checked a flower market dataset and rejected it: its sales average about 200 on every weekday and in every
month, so there is no pattern to learn.

## How it works

```
Kaggle data ─► clean and count gaps ─► encrypt PHI (HSS) ─► features from the past only
            ─► split by date ─► score baseline ─► train and score model ─► outputs/
```

### PHI protection (HSS)

1. Name, phone, birth date, address and patient ID are encrypted with AES-256-GCM.
2. The patient ID becomes a token made with a secret key (HMAC-SHA256). One patient's days stay together, but the token
   cannot be turned back into the ID without the key.
3. Only the token and the vitals reach the training code. The run stops if a PHI column is present.
4. The key stays in `secret.key`, which is not committed. Each computer makes its own, so tokens differ between computers.

Vitals are not encrypted during training, because a model cannot learn a trend from encrypted numbers. Reading dates
also stay, because the model needs them in order. With real patients, dates count as PHI too and need their own protection.

With the key, an authorised person can see who a flagged token is: `python phi.py TOKEN`

### Features and target

| | HSS | ESS |
|---|---|---|
| One row | One patient on one day | One flower on one day |
| Target | `risk_next_day`: 1 if any reading tomorrow has SpO2 below 92 or systolic BP of 160 or more | `units_sold` on the predicted day |
| Features | Today's heart rate, BP and SpO2, the average of up to 7 earlier days, the change between them, lowest SpO2, highest BP, risk today | Sales 1, 7 and 14 days ago, averages of 7 and 28 days, recent price, weekday, how close an event is |
| Baseline | Same status as today | Same day last week |
| Models compared | Logistic regression, random forest | Linear regression, random forest |
| Train / test split | Before / from 16 Feb 2025 | Before / from 1 Feb 2025 |

### How we avoid leakage

- The split is by date, never random.
- Averages are shifted by one day, so the predicted day is never inside its own average.
- Tests change the future value and check that the features stay the same.
- The model was chosen on a validation period inside the training data, not on the test days.
- Columns such as `event_label`, `overall_risk` and `scenario` in the HSS file describe the outcome, so they are not used.

## Each person's contribution

| Person | Work |
|---|---|
| Arshad Kamran | Data selection, cleaning, PHI encryption, features, models, testing and report |

## One unresolved issue

**We do not know if the HSS model works for patients at home.** The brief is about home monitoring with about three
readings a day. The only suitable public data we found is simulated ICU data with a reading every 15 minutes. At home,
the lowest SpO2 of the day could fall between two readings and be missed. Before any real use, the model must be tested
on real home readings, with limits set by clinicians.

## Other limits

- BP never reaches 160 in this data, so the model has learned only SpO2 risk.
- A patient's first day has no history, so it is not scored and needs a manual review.
- The flower data has no stock information. If a flower sold out, real demand was higher than we can see.
- With your own data, the forecast can be too low for a shop with steady sales, because the model learned from a shop
  where sales jump a lot. Train it on that shop's data first.
- Very large spikes are missed. On 10 May 2025, 1,532 units of baby's breath were sold and the forecast was 321.

## Files

```
trend-prediction/
├── run_all.py          # Runs everything and writes outputs/
├── dashboard.py        # Web dashboard
├── charts.py           # Charts for the dashboard
├── hss.py              # Patient risk: cleaning, features, models, scores
├── ess.py              # Flower demand: cleaning, features, models, scores
├── phi.py              # Encrypts patient details, makes tokens
├── download_data.py    # Gets the data from Kaggle
├── data/               # Columns we use from the two datasets
├── outputs/            # Results, final tables, charts
└── tests/              # Automated tests
```
