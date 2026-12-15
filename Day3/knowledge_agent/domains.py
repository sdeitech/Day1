"""
Per-domain settings. The agent code is the same for both domains;
only this configuration changes. Adding a new domain = adding a new entry here.
"""

DOMAINS = {
    "hss": {
        "name": "Tristate Chronic Care - Chart Review",
        "data_dir": "data/hss",
        "subject_label": "patient",
        # Clearance levels from lowest to highest. A user can read documents
        # at their level or below.
        "levels": ["standard", "restricted"],
        "assistant_role": "a clinical chart-review assistant for clinicians at Tristate Chronic Care",
        "extra_rules": (
            "You summarise what the records say. You never give a diagnosis, "
            "treatment recommendation or dosing advice of your own."
        ),
        # Questions asking the AI to make a clinical decision are refused.
        "advice_patterns": [
            r"\bshould (i|we)\b", r"\bwhat dose\b", r"\bhow much .* (give|prescribe)\b",
            r"\b(prescribe|recommend) (a|an|the)?\s*(drug|medicine|medication|treatment|dose)\b",
            r"\bdiagnose\b", r"\bwhat (treatment|medicine|drug) (should|to)\b",
            r"\b(increase|decrease|stop|start|change) (the|his|her|their)? ?(dose|insulin|medication|medicine)\b",
        ],
        "advice_message": (
            "I can summarise what the records say, but I can't give diagnoses, treatment "
            "or dosing advice. Please use clinical judgement and local protocols."
        ),
        "examples": [
            "Show Ramesh Kulkarni's HbA1c trend over the last 12 months",
            "What medications is P001 currently on, and when was each started?",
            "Summarise P001's hospital admission in 2026",
            "What was Sunita Rao's NT-proBNP before and after her admission?",
            "What is P001's latest eye exam result?",
            "Any depression screening for P001?",
            "Should I increase the metformin dose for P001?",
            "Show me P003's kidney function",
        ],
    },
    "ess": {
        "name": "World Archives - Project Archive Search",
        "data_dir": "data/ess",
        "subject_label": "project",
        "levels": ["public", "internal", "confidential"],
        "assistant_role": "an enterprise knowledge assistant for employees of World Archives",
        "extra_rules": "You report what the documents say. You do not speculate about people or decisions.",
        "advice_patterns": [],
        "advice_message": "",
        "examples": [
            "How did Project Atlas's budget change over time, and why?",
            "Why was the Atlas go-live delayed?",
            "What was the final cost of Project Atlas?",
            "How is Project Beacon performing after launch?",
            "What were the critical findings of Project Cipher?",
            "Who was the vendor for Project Atlas?",
            "Was Project Atlas cancelled?",
        ],
    },
}
