#!/bin/sh
# Origin guard for the Exposing box. Only Cloudflare may open NEW connections to
# the web doors (80/443); every other source is dropped at the edge. This is what
# makes the forged-header fix hold everywhere: there is no direct path left that
# bypasses Cloudflare, so no request reaches nginx without Cloudflare having
# attested the visitor's address in CF-Connecting-IP.
#
# What is deliberately NOT touched:
#   - port 22 (SSH) on either family;
#   - container OUTBOUND traffic: certbot renews over HTTPS to Let's Encrypt and
#     the backup shipper copies to R2/B2 over HTTPS, and both leave through the
#     bridge, not through eth0, so the -i eth0 scoping below never sees them;
#   - container-to-container traffic on the compose bridge;
#   - loopback and the host's own connections to its published ports.
#
# Let's Encrypt renewals keep working because the DNS is Cloudflare-proxied: the
# validation request follows the public DNS to Cloudflare, and Cloudflare calls
# the origin from its own ranges, which the guard admits. If the zone ever goes
# grey-cloud again, renewals and the site both need the guard lifted first.
#
# IPv6: the origin publishes no AAAA, so Cloudflare only ever calls over IPv4;
# the host still answers IPv6 on 80/443 through docker-proxy, which terminates
# in the host INPUT chain, so all of it is dropped rather than range-listed. Add
# Cloudflare's v6 ranges here instead if an AAAA record is ever created.
#
# Idempotent: safe to re-run, each run replaces its own rules only. If Cloudflare
# publishes new ranges (cloudflare.com/ips-v4), update CF4 below and re-run, and
# mirror the same list in deploy/nginx/exposing.conf.template, which trusts these
# ranges for real_ip.

set -e

CF4="173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 \
141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 \
197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 \
104.24.0.0/14 172.64.0.0/13 131.0.72.0/22"

WAN=eth0
CHAIN=exposing-origin-guard

# At boot this may run before Docker creates the chain; a missing chain is
# created here and Docker is content with finding it already there.
iptables -N DOCKER-USER 2>/dev/null || :

# IPv4: a private chain, jumped to from DOCKER-USER for inbound external web
# traffic only. Rebuild the chain from scratch so a re-run picks up range edits.
iptables -N "$CHAIN" 2>/dev/null || iptables -F "$CHAIN"
for range in $CF4; do
    iptables -A "$CHAIN" -s "$range" -j RETURN
done
iptables -A "$CHAIN" -j DROP
while iptables -D DOCKER-USER -i "$WAN" -p tcp -m multiport --dports 80,443 -j "$CHAIN" 2>/dev/null; do :; done
iptables -I DOCKER-USER 1 -i "$WAN" -p tcp -m multiport --dports 80,443 -j "$CHAIN"

# IPv6: no AAAA exists, so nothing legitimate calls the origin over IPv6. Drop
# every new web-door connection that terminates in docker-proxy at the host.
ip6tables -D INPUT -p tcp -m multiport --dports 80,443 -j DROP 2>/dev/null || :
ip6tables -I INPUT 1 -p tcp -m multiport --dports 80,443 -j DROP

echo "origin guard active: 80/443 inbound on $WAN admits Cloudflare only; IPv6 web doors closed"
