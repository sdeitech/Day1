"""Download both Kaggle datasets and keep only the columns we need. No Kaggle login is needed.

The small copies in data/ are already in the repository, so running this is optional.
"""

import io
import json
import ssl
import urllib.request
import zipfile
from pathlib import Path

import certifi
import pandas as pd

DATA = Path(__file__).parent / "data"
URL = "https://www.kaggle.com/api/v1/datasets/download/"
HSS = "pallachetanareddy/icu-patient-vitals-monitoring-dataset"
ESS = "windyrain789/flower-retail-sales-and-analytics-dataset"

# Flower names in the source file are Chinese.
FLOWERS = {
    "红玫瑰": "Red rose", "粉玫瑰": "Pink rose", "白玫瑰": "White rose", "康乃馨": "Carnation", "百合": "Lily",
    "满天星": "Baby's breath", "向日葵": "Sunflower", "洋桔梗": "Lisianthus", "郁金香": "Tulip", "芍药": "Peony",
    "绣球花": "Hydrangea", "雏菊": "Daisy",
}


def fetch(name: str, file: str) -> io.BytesIO:
    print("Downloading", name)
    with urllib.request.urlopen(URL + name, timeout=120, context=ssl.create_default_context(cafile=certifi.where())) as response:
        archive = zipfile.ZipFile(io.BytesIO(response.read()))
    member = next(m for m in archive.namelist() if m.endswith(file))
    return io.BytesIO(archive.read(member))


def main():
    DATA.mkdir(exist_ok=True)
    vitals = pd.read_csv(fetch(HSS, "patient_vitals.csv"))
    vitals[["patient_id", "timestamp", "age", "heart_rate", "systolic_bp", "spo2"]].to_csv(
        DATA / "hss_patient_readings.csv.gz", index=False, compression={"method": "gzip", "mtime": 0})

    sales = pd.DataFrame(json.load(fetch(ESS, "data_sales_records.json")))
    sales["flower"] = sales["flower_name"].map(FLOWERS).fillna(sales["flower_name"])
    sales[["id", "sale_date", "flower", "quantity", "unit_price"]].to_csv(DATA / "ess_flower_sales.csv", index=False)
    print("Saved", len(vitals), "readings and", len(sales), "sales")


if __name__ == "__main__":
    main()
