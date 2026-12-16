# Day1

AI Training

This branch has two small healthcare AI agents and one prediction project.

| Project | Description |
|---|---|
| [health-agent](health-agent/) | Chat assistant for daily medicines, missed doses, weekly health report, hospital in budget, emergency help in Chrome, and RAG answers from patient (HSS) and company (ESS) documents |
| [trend-prediction](trend-prediction/) | HSS: which patients may be at risk tomorrow. ESS: how many flowers will sell tomorrow. Trained on Kaggle data, with patient details encrypted first |
| [medicine-image-agent](medicine-image-agent/) | Reads a photo of a medicine strip or prescription and explains the dose, timing and quantity |

## What improved from the first agent to the second

| | medicine-image-agent | health-agent |
|---|---|---|
| Input | One photo | Chat in English or Hinglish, plus forms |
| Memory | None | Keeps medicines, doses and readings |
| Actions | Explains only | Marks doses, saves readings, opens Chrome, demo booking |
| Without an AI key | One fixed sample answer | Answers common questions from stored data |
| Emergency | Not handled | 112 and 108, and nearby hospitals in Chrome |
| Documents | None | RAG over HSS and ESS documents, with access rules and checked quotes |
| Tests | None | Automated tests included |

## Structure

```
Day1/
├── README.md
├── health-agent/            # Chat agent 
├── medicine-image-agent/    # Photo agent
└── trend-prediction/        # HSS and ESS prediction models
```

Setup steps are in each project's README.
