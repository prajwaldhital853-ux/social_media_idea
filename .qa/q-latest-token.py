from apps.notifications.models import PushDevice

row = PushDevice.objects.order_by('-created_at').first()
if row:
    print(row.token)
