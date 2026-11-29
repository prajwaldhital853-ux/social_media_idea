from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('wallet', '0011_lot_ledger_rebalance'),
    ]

    operations = [
        migrations.AddField(
            model_name='coinrequest',
            name='pdf_url',
            field=models.URLField(blank=True),
        ),
    ]
