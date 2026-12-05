#!/bin/sh
# Get the first Let's Encrypt certificate for this box, and re-issue one when the
# domain or the DNS changed.
#
#   sh tls.sh exposing.example.com you@example.com
#   sh tls.sh api.exposing.example.com you@example.com
#   sh tls.sh --force                      # re-issue the configured domain now
#   sh tls.sh exposing.example.com you@example.com extra.example.com   # more names, one cert
#
# Run this from the server, inside deploy/, after `docker compose up -d`. It is not
# needed for routine renewals: the certbot container in the compose file renews on
# its own twice a day using the webroot, which works while the site stays up.
#
# With no arguments it takes EXPOSING_DOMAIN, which is the API host. For the member site
# name it explicitly, and it picks up the names nginx serves from that one certificate on
# its own: the www alias and EXPOSING_ADMIN_DOMAIN, the staff console. A lineage that
# covers only the apex makes every www visitor land on a TLS handshake that has no name
# they asked for, and a console missing from it is a staff browser warning on every shift.
#
# This one uses the standalone challenge instead of the webroot, which means it owns
# port 80 for about twenty seconds and takes the site down while it runs. That is the
# right trade here for two reasons. On a first boot Nginx cannot start at all without
# a certificate (it reads ssl_certificate at config load), so there is nothing to
# serve the challenge from anyway, and planting a throwaway self-signed pair to get
# past that would leave a lineage certbot then refuses to adopt. On a re-issue, a
# twenty second window beats a certificate that silently never arrived.
set -eu

cd "$(dirname "$0")"

FORCE=0
if [ "${1:-}" = "--force" ]; then
    FORCE=1
    shift
fi

domain="${1:-}"
email="${2:-}"
# Spelled out instead of `shift $#`: a top-level `[ $# -gt 0 ] && shift $#` exits 1 when
# there is nothing to shift, and set -e takes the script down on the run where nobody
# passed extra names, which is the common one.
if [ $# -ge 2 ]; then shift 2; elif [ $# -eq 1 ]; then shift 1; fi
# Anything past the contact address is another name on the same certificate. Let's
# Encrypt allows up to 100, and one lineage for apex plus alias is what nginx reads:
# the paths below are written from the first name only.
extras="$*"

env_get() {
    # No sourcing of .env: values can contain spaces, and `.` would then try to run
    # part of a password as a command.
    [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d "\"'" || true
}

[ -n "$domain" ] || domain="$(env_get EXPOSING_DOMAIN)"
[ -n "$email" ] || email="$(env_get TLS_CONTACT_EMAIL)"

if [ -z "$domain" ]; then
    echo "usage: sh tls.sh <domain> <contact-email> [extra names...]" >&2
    echo "(or set EXPOSING_DOMAIN and TLS_CONTACT_EMAIL in deploy/.env)" >&2
    exit 2
fi
if [ -z "$email" ]; then
    echo "Let's Encrypt wants a contact address for expiry notices: sh tls.sh $domain you@example.com" >&2
    exit 2
fi

if [ "$domain" = "$(env_get EXPOSING_SITE_DOMAIN)" ]; then
    case " $extras " in
        *" www.$domain "*) ;;
        *) extras="$extras www.$domain" ;;
    esac
    # The staff console rides the site's lineage rather than carrying its own, because
    # nginx reads one pair of files for both names and a second lineage is a second
    # expiry nobody is watching. Cheap to forget and expensive to notice: the console
    # starts up, works, and every staff browser warns about the certificate.
    admin_domain="$(env_get EXPOSING_ADMIN_DOMAIN)"
    if [ -n "$admin_domain" ]; then
        case " $extras " in
            *" $admin_domain "*) ;;
            *) extras="$extras $admin_domain" ;;
        esac
    fi
fi

if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
else
    echo "neither 'docker compose' nor 'docker-compose' is on this box" >&2
    exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
    echo "docker is not installed or your user is not in the docker group" >&2
    exit 1
fi

echo "checking that every name below resolves to this box"
# IPv4 only, on purpose. The box answers on the address Docker publishes, and a lookup
# that returns an AAAA record first would make this comparison fail on a correctly
# configured domain and refuse the certificate.
first_v4() { grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | head -1; }
public_ip="$(curl -fsS --max-time 10 https://api.ipify.org 2>/dev/null | first_v4 || true)"
for name in "$domain" $extras; do
    answered_ip="$(getent hosts "$name" 2>/dev/null | awk '{print $1}' | first_v4 || true)"
    if [ -z "$answered_ip" ]; then
        answered_ip="$(nslookup -type=A "$name" 2>/dev/null | grep -E '^Address: ' | awk '{print $2}' | first_v4 || true)"
    fi
    if [ -z "$answered_ip" ]; then
        echo "FAIL: ${name} does not resolve yet. Point its A record at ${public_ip:-this box} first." >&2
        exit 1
    fi
    if [ -n "$public_ip" ] && [ "$answered_ip" != "$public_ip" ]; then
        echo "FAIL: ${name} resolves to ${answered_ip} but this box is ${public_ip}." >&2
        echo "Issuing now would fail the http-01 check, and Cloudflare would keep sending" >&2
        echo "visitors to the old host. Fix the record (or the grey cloud icon) and rerun." >&2
        exit 1
    fi
    echo "  ${name} -> ${answered_ip}"
done
echo "  this box -> ${public_ip:-unknown}"

# Port 80 has to be free for the standalone server.
$COMPOSE stop nginx >/dev/null 2>&1 || true

names=""
for name in "$domain" $extras; do
    names="$names -d $name"
done

# Does a lineage for this name already exist? If it does and the list below is longer than
# the one on it, certbot wants to be told that adding names is intended: with
# --non-interactive it refuses to guess between --expand and --keep, which is the right
# behaviour but reads as an unexplained failure the day somebody adds the console's
# hostname to an already issued certificate.
extra=""
existing="$($COMPOSE run --rm --no-deps --entrypoint "" certbot certbot certificates 2>/dev/null || true)"
case "$existing" in
    *"Certificate Name: $domain"*) extra="--expand" ;;
esac

echo "requesting the certificate"
set +e
if [ "$FORCE" = "1" ]; then
    $COMPOSE run --rm --no-deps --publish 80:80 --entrypoint "" certbot \
        certbot certonly --standalone --force-renewal $extra \
        $names -m "$email" --agree-tos --non-interactive
else
    $COMPOSE run --rm --no-deps --publish 80:80 --entrypoint "" certbot \
        certbot certonly --standalone $extra \
        $names -m "$email" --agree-tos --non-interactive
fi
rc=$?
set -e

# Nginx comes back either way: leaving the site down because one challenge failed is
# a worse outage than serving on a certificate that has a few days left.
$COMPOSE up -d nginx >/dev/null 2>&1 || true

if [ "$rc" -ne 0 ]; then
    echo "FAIL: certbot exited ${rc}. The usual causes, in order:" >&2
    echo "  - port 80 unreachable (a cloud firewall, or ufw, not just Docker)" >&2
    echo "  - Cloudflare proxying: set the record to DNS only until the first issue" >&2
    echo "  - rate limits after repeated attempts: wait an hour before retrying" >&2
    echo "Nginx was restarted with the certificate it already had." >&2
    exit "$rc"
fi

$COMPOSE exec -T nginx nginx -s reload 2>/dev/null || $COMPOSE restart nginx >/dev/null 2>&1 || true

echo
echo "what the box answers from outside now:"
# Read over the wire rather than from the pem file: nginx alpine ships no openssl
# binary, and a certificate nobody fetched is not the same claim as a live TLS
# handshake that named the issuer. This is the line that says the edge is up.
curl -fsSv --max-time 20 "https://${domain}/api/ping/" 2>&1 \
    | grep -E 'SSL certificate verify|subject:|issuer:|expire date|HTTP/' || true
echo
echo "Renewal needs no one: the certbot container checks twice a day over the webroot."
echo "Prove the chain again with:"
echo "  curl -Iv https://${domain}/api/ping/ 2>&1 | grep -E 'issuer|HTTP/'"
