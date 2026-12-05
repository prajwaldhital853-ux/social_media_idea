# The backup and restore container.
#
#   docker compose build dbdump
#
# This is postgres:18-alpine plus one package. The base is chosen so the client
# tools match the server major: pg_dump refuses to dump a newer server than itself,
# and a restore with the wrong pg_restore is the kind of failure you discover at the
# worst possible moment. The live database reads PostgreSQL 18.7, so this says 18.
# If the server major ever moves, this line moves in the same commit, or the nightly
# job starts failing on its first command and nothing else on the box reports it.
#
# The added package is the point of this file. Alpine's postgresql18 depends on
# libssl3 and libcrypto3, the libraries, and NOT on the openssl command, so the stock
# image has no /usr/bin/openssl to encrypt anything with. The official image installs
# it only as a build-time dependency and removes it again. Without this layer the
# backup job fails on its very first run, and nothing about a healthy database tells
# you that no copy has ever left the box.
FROM postgres:18-alpine

RUN apk add --no-cache openssl

# The dump loop writes into /backups, which the compose file mounts from the shared
# staging volume. The command itself stays in docker-compose.yml so there is one place
# that says what each container runs.
