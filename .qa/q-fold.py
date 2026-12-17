from django.core.cache import cache
from apps.notifications import mobile

cache.clear()
print('first  ', mobile._folded(7, 'message:42'))
print('second ', mobile._folded(7, 'message:42'))
print('other  ', mobile._folded(8, 'message:42'))
print('follow ', mobile._folded(7, 'follow:user:42'))
print('follow2', mobile._folded(7, 'follow:user:42'))
print('window ', cache.ttl('mpush:7:message:42') if hasattr(cache, 'ttl') else 'n/a')
