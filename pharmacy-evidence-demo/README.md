# Explainable pharmacy supplier recommendation
Synthetic data, fictional suppliers.

    .venv/bin/streamlit run app.py    # main app, http://localhost:8501
    python3 server.py                 # backup without dependencies, http://localhost:8000
    python3 -m unittest -v            # acceptance checks

Setup elsewhere: `python3 -m venv .venv && .venv/bin/pip install streamlit`. Live AI needs a signed-in `claude` CLI.
Flow: authorised evidence (SHA-256 pinned) -> figures computed by code -> policy rule -> AI claims -> claim gate.

## 3 agentic use cases
Extension ideas for this project. Today the app has one AI step (writing claims); these agents are not built yet.

1. **Evidence collector agent:** finds supplier quotes and audit files, checks authorisation and hash, and flags missing or outdated sources. A person approves each new source.
2. **Self-correcting explanation agent:** writes claims, reads the claim gate's rejection reasons, fixes the claims and retries up to a set limit. Only accepted claims are shown.
3. **Supplier negotiation agent:** runs what-if scenarios with the code engine, finds the price or service gap that changes the decision, and drafts questions for the supplier. A person reviews them before sending.
