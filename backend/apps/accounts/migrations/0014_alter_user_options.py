from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0013_devicetrust_last_agent_devicetrust_last_ip'),
    ]

    operations = [
        migrations.AlterModelOptions(
            name='user',
            options={'verbose_name': 'user', 'verbose_name_plural': 'users'},
        ),
    ]
