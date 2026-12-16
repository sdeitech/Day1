from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline


_EXAMPLES = {
    "book_appointment": [
        "I want to book an appointment",
        "schedule a visit with a doctor",
        "make me a medical appointment",
        "I need to see a specialist",
        "can I get an appointment",
        "book a doctor for me",
    ],
    "change_appointment": [
        "change my appointment",
        "reschedule my doctor visit",
        "I need to change the appointment date",
        "update my booking",
        "move my appointment to another time",
        "edit my appointment details",
    ],
    "cancel_appointment": [
        "cancel my appointment",
        "I do not want the booking",
        "please cancel my doctor visit",
        "I need to cancel",
        "withdraw my appointment",
        "delete my booking",
    ],
    "check_appointment": [
        "check my appointment details",
        "when is my appointment",
        "look up my booking",
        "show appointment information",
        "what time did I book",
        "find my appointment",
    ],
    "general_medical_inquiry": [
        "I have a question about a doctor",
        "what medical specialties are available",
        "tell me about this clinic",
        "I have a general health question",
        "what services do you offer",
        "I need information about the clinic",
    ],
}


class IntentClassifier:
    """Lightweight intent classifier; it never confirms or changes a booking."""

    def __init__(self):
        texts = []
        labels = []
        for label, examples in _EXAMPLES.items():
            texts.extend(examples)
            labels.extend([label] * len(examples))
        self.pipeline = Pipeline(
            [
                ("tfidf", TfidfVectorizer(ngram_range=(1, 2), lowercase=True)),
                ("classifier", LogisticRegression(max_iter=1000)),
            ]
        )
        self.pipeline.fit(texts, labels)

    def classify(self, message):
        if not str(message).strip():
            return "general_medical_inquiry"
        return self.pipeline.predict([str(message)])[0]
