# Results

This file is written by `python run_all.py`. Do not edit it by hand.

## 1. Scores, baseline and model side by side

### HSS: risk tomorrow, yes or no

Trained on 2,304 patient-days before 16 Feb 2025. Tested on 1,186 patient-days from that date.

| Method | Caught (TP) | False alarms (FP) | Missed (FN) | Correct no-risk (TN) | Recall | Precision | Accuracy | New risk caught |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline: same as today | 302 | 101 | 76 | 707 | 80% | 75% | 85% | 0 of 76 |
| Logistic regression | 314 | 93 | 64 | 715 | 83% | 77% | 87% | 19 of 76 |
| Random forest (chosen) | 344 | 104 | 34 | 704 | 91% | 77% | 88% | 48 of 76 |

- **Recall** is the main measure: of all real risk days, how many did we catch?
- The model missed 34 risk days, the baseline missed 76. False alarms: 104 against 101.
- **New risk** means fine today, at risk tomorrow. The baseline can never catch these. The model caught 48 of 76.
- Accuracy alone misleads: always saying "no risk" would score 68% and catch nobody.
- Only on patients never seen in training (964 patient-days): recall 90%, precision 76%.
- What the model relies on most: lowest SpO2 today, SpO2 today, change in SpO2, change in BP.

What happens if the flag limit is moved (a clinician should choose this):

| Flag when probability is at least | Caught | Missed | False alarms | Recall | Precision |
| --- | --- | --- | --- | --- | --- |
| 0.3 | 365 | 13 | 181 | 97% | 67% |
| 0.5 | 344 | 34 | 104 | 91% | 77% |
| 0.7 | 305 | 73 | 41 | 81% | 88% |

![One patient, flagged a day early](hss_trend.png)

### ESS: units sold tomorrow

Trained on 4,423 flower-days before 1 Feb 2025. Tested on 1,440 flower-days from that date.

| Method | MAE (units) | WAPE |
| --- | --- | --- |
| Baseline: same day last week | 74.0 | 89.3% |
| Linear regression (chosen) | 54.0 | 65.2% |
| Random forest | 53.6 | 64.7% |

- The model cut the average error by 27%.
- **A WAPE of 65% is still high.** For one flower on one day this is not accurate enough to order from without a person checking.
- Adding up the daily forecasts over a week, WAPE is 27%, against 45% for the baseline. Daily ups and downs cancel out. This is still made of one-day-ahead forecasts, not a week-ahead forecast.
- Near events, WAPE is 66% (baseline 85%). On normal days it is 65% (baseline 91%).

![Sold and forecast units](ess_forecast.png)

### How the model was chosen

Both models were compared on the last part of the training period, before the test days were used.

| Use case | Compared by | Simple model | Random forest | Chosen |
| --- | --- | --- | --- | --- |
| HSS | Recall, higher is better | 81% | 87% | Random forest |
| ESS | MAE, lower is better | 33.4 | 33.8 | Linear regression |

The simple model is logistic regression for HSS and linear regression for ESS.

## 2. Final output tables

Full tables: [hss_final_table.csv](hss_final_table.csv) and [ess_final_table.csv](ess_final_table.csv).

**HSS**, highest-risk patients for 16 Feb 2025. The token replaces the patient's identity.

| Patient token | SpO2 | Change | Heart rate | Probability | Flag | What changed | What really happened |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T2ce9f6e7 | 91.3 | -4.3 | 76 | 98% | Review | crossed the limit today; SpO2 down 4.3 from own average; heart rate up 16 | Risk |
| T1b57c260 | 91.3 | -3.5 | 94 | 97% | Review | crossed the limit today; SpO2 down 3.5 from own average; heart rate up 20 | Risk |
| T395039a1 | 88.8 | -3.2 | 97 | 97% | Review | crossed the limit today; SpO2 down 3.2 from own average; heart rate up 18 | Risk |
| Te17a33e3 | 89.9 | -3.7 | 113 | 97% | Review | crossed the limit today; SpO2 down 3.7 from own average; heart rate up 19 | Risk |
| Te4ece54a | 89.7 | -5.1 | 90 | 97% | Review | crossed the limit today; SpO2 down 5.1 from own average; heart rate up 20 | Risk |
| T30f373f8 | 89.0 | -2.8 | 97 | 96% | Review | crossed the limit today; SpO2 down 2.8 from own average; heart rate up 16 | Risk |

A flag asks a clinician to review the patient. It is not a diagnosis.

**ESS**, forecast for Saturday 10 May 2025, the day before Mother's Day:

| Flower | Same day last week | Forecast | Really sold | Error |
| --- | --- | --- | --- | --- |
| Baby's breath | 38 | 321 | 1532 | 1211 |
| Carnation | 264 | 311 | 616 | 305 |
| Daisy | 101 | 155 | 134 | 21 |
| Hydrangea | 115 | 150 | 0 | 150 |
| Lily | 291 | 409 | 771 | 362 |
| Lisianthus | 162 | 229 | 338 | 109 |
| Peony | 126 | 192 | 55 | 137 |
| Pink rose | 0 | 144 | 80 | 64 |
| Red rose | 36 | 162 | 195 | 33 |
| Sunflower | 116 | 171 | 96 | 75 |
| Tulip | 0 | 146 | 14 | 132 |
| White rose | 40 | 147 | 70 | 77 |

## 3. Data gaps and how they were handled

A count of 0 means the check ran and found nothing.

**HSS**

| Gap | Count | What we did |
| --- | --- | --- |
| Duplicate rows | 0 | Extra copies removed |
| Missing or unreadable date | 0 | Rows removed, because a trend needs an order |
| Two readings for one patient at one time | 0 | First one kept |
| Missing vitals | 0 | Left blank and counted, never assumed normal |
| Impossible values | 0 | Treated as missing |
| Systolic BP of 160 or more | 0 | Highest BP is 147, so only SpO2 ever creates risk. Rule kept, limit reported |
| Patient's first day, no earlier days to compare | 500 | Not scored, must be reviewed by hand |
| Last day, tomorrow unknown | 500 | Cannot be used to train or test |
| Days with fewer than 96 readings | 982 | Kept, mostly the day of arrival or discharge |
| No device ID in the file | 383,540 | A jump caused by a new device cannot be detected |

**ESS**

| Gap | Count | What we did |
| --- | --- | --- |
| Duplicate rows | 0 | Extra copies removed |
| Different spellings of one flower | 0 | Names standardised (also translated from Chinese) |
| Missing date or name, or no valid quantity or price | 0 | Rows removed |
| Dates with no sales at all | 0 | Would be left blank, never filled with zero |
| Flower with no sale on a day other flowers sold (20% of rows) | 1,239 | Counted as 0, because the platform was open. This is an assumption |
| First 28 days of each flower, not enough history | 341 | Not used to train or test |
| No stock or stockout column | 12,401 | We see what sold, not what customers wanted, so the forecast can be too low |
| No waste, promotion or weather column | 12,401 | Event dates added from the calendar, the rest is unknown |
| Only 17 months of data | 517 | Each yearly event is seen once in training |
