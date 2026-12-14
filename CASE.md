# Case: Study Planner Agent (my project)

**Deterministic** (fixed code, always same result):
- Getting today's date
- Saving, listing and marking tasks done in tasks.json
- Making the date table for the next 2 weeks

**AI** (model understands or writes text):
- Understanding "DBMS exam on Friday, 6 hours" and turning it into title, date, priority, hours
- Suggesting topics to study and writing replies

**Agentic** (AI decides steps, uses tools, loops):
- "Plan my week": the agent calls list_tasks, reads the tasks, then makes a day-by-day plan by deadline and priority
- "I finished task 1": the agent calls complete_task and updates the list

**Rule:** AI understands and decides; code does exact work like dates and saving data.
