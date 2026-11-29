from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0011_alter_user_options_emailotp_payload_and_more'),
    ]

    operations = [
        migrations.AddField(
            model_name='devicetrust',
            name='last_ip',
            field=models.CharField(blank=True, max_length=60),
        ),
        migrations.AddField(
            model_name='devicetrust',
            name='last_agent',
            field=models.CharField(blank=True, max_length=300),
        ),
    ]
