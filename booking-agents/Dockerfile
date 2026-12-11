FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
ENV BOOKING_DB=/data/bookings.db
VOLUME ["/data"]
EXPOSE 8000
CMD ["uvicorn", "booking_agents.server:app", "--host", "0.0.0.0", "--port", "8000"]
