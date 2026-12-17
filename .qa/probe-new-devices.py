from django.utils import timezone
from apps.notifications.models import PushDevice

cut = timezone.now() - timezone.timedelta(hours=12)
print('total devices:', PushDevice.objects.count())
print('registered in the last 12h:', PushDevice.objects.filter(created_at__gte=cut).count())
for d in PushDevice.objects.select_related('user').order_by('-created_at')[:12]:
    print(
        d.id, d.user.username, d.platform, 'sound=%s' % d.sound, 'fails=%s' % d.fails,
        d.token[:22] + '...', d.created_at,
    )
