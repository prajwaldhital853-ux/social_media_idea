from celery import shared_task


@shared_task
def heal_tallies(chunk=500):
    """Re-count every post's comment numbers against the rows themselves.

    The doors keep the stored tallies exact, and a tally is a number two doors can
    write, so this is the net under them: it reads what the rows say and heals only the
    columns that disagree. A page of posts at a time, oldest first, because the table
    it walks belongs to a running site. What it reports is the number it corrected, and
    zero is the expected answer on a healthy box.
    """
    from apps.comments import tallies
    return tallies.reconcile_all(chunk=chunk)
