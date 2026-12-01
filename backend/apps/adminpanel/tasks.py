"""The desk's watches, on a clock instead of on a click.

Every check here already ran, but only from a page somebody opened: the alert
conditions were walked while the overview loaded, and the payment-proof retention
while the coin queue loaded. A console nobody logs into is then a console that never
learns anything, which is the reverse of what an alert desk is for. On one server that
is the whole argument: the volume fills up at 3am, nobody has the screen open, and the
first person to find out is the one whose upload fails.

Nothing here is a decision. Each task calls the same function the page called, with the
thresholds the Admin set, and writes what it found.
"""

from celery import shared_task


@shared_task
def scan_alerts():
    """Walk every condition and raise what is true, so the staff bell can say it.

    The scan already costs a handful of indexed counts plus one directory walk behind a
    cache, which is why it is on a clock measured in minutes rather than in seconds:
    the same number a seat sees when it opens the overview.
    """
    from . import alerts
    return {'raised': len(alerts.scan())}


@shared_task
def sweep_proofs():
    """Delete the payment screenshots the retention window has passed.

    A member paid real money and handed over a picture of their own bank record. Held
    past the window, that picture is a liability the desk promised to bound, and a
    promise that only keeps itself while somebody is looking at the queue is not one.
    """
    from . import coins
    return coins.sweep()
