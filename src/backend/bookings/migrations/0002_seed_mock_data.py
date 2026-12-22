from django.db import migrations


def seed_forward(apps, schema_editor):
    from backend.bookings.mock_data import seed

    seed({name: apps.get_model("bookings", name) for name in
          ("Clinic", "Doctor", "Product", "WorkshopClass", "ClassSession")})


class Migration(migrations.Migration):
    dependencies = [("bookings", "0001_initial")]
    operations = [migrations.RunPython(seed_forward, migrations.RunPython.noop)]
