# The member site: the Next.js app at the repository root, running as its own Node
# process on the same box as the API it talks to.
#
#   docker build -f deploy/web.Dockerfile -t exposing-web .
#
# `output: 'standalone'` in next.config.js is what makes this image possible. Without
# it, the runtime needs the whole node_modules tree (a few hundred MB and most of it is
# the compiler), and the only alternative is copying the dev dependencies onto a server
# that never builds anything. Standalone writes a directory holding server.js plus
# exactly the modules the server imports, traced at build.
#
# The build context is the repository root and the ignore file is the one beside this
# one: deploy/web.Dockerfile.dockerignore wins over .dockerignore for this image, which
# is what lets the Python image keep excluding app/, components/ and lib/ while this one
# reads them. BuildKit only; `docker compose` uses it by default.
#
# Two directories have to be copied into the standalone tree by hand because Next
# deliberately leaves them out of it: .next/static (the chunks the browser downloads,
# which the server would otherwise 404 on) and public/. A page that renders but ships no
# CSS, with a broken favicon, is this step forgotten.
FROM node:20-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
# Pinned install, and only production plus build dependencies. `npm ci` deletes
# node_modules before writing it, which is what keeps a stale local tree out of the
# image, and it fails rather than silently resolving a different version when the
# lockfile and package.json disagree.
RUN npm ci --no-audit --no-fund

FROM node:20-alpine AS build
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# NEXT_PUBLIC_* names are inlined into the browser bundle at build, so a row set only on
# the running container changes nothing: the share links, the OG image host and the
# manifest all come from the value compiled in here. SITE_URL is the address a member is
# reading, never the API's, so it is the apex even though /api lands on Django.
ARG NEXT_PUBLIC_SITE_URL=https://exposing.online
ARG NEXT_PUBLIC_EXPOSING_ENV=production
# Baked into the rewrite destinations in routes-manifest.json, which is written at build
# and never re-read from the environment afterwards. On this box nginx answers /api
# before the request ever reaches Node, so the value below is the correct answer for the
# cases that bypass that, not the hot path.
ARG EXPOSING_API_ORIGIN=http://api:8000
# Reporting is a build decision for the browser half: an empty DSN compiles the SDK out
# of the bundle entirely, and there is no row to flip on the running container.
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG SENTRY_RELEASE=

ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_EXPOSING_ENV=$NEXT_PUBLIC_EXPOSING_ENV \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_API=on \
    EXPOSING_API_ORIGIN=$EXPOSING_API_ORIGIN \
    SENTRY_RELEASE=$SENTRY_RELEASE

# The credential that files source maps in Sentry. Mounted for this one RUN and nowhere
# else: it never appears in `docker image history`, in an image layer, or in the runner
# stage. No file means no token means next.config.js compiles the reporting out, so a
# checkout that has not switched Sentry on still builds.
RUN --mount=type=secret,id=sentry_auth \
    SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth 2>/dev/null || true)" npm run build

FROM node:20-alpine AS runner
WORKDIR /app
# The build stage's copy of this row only reached the rewrite table baked into
# routes-manifest.json. The server also reads the API directly, on every page it renders for
# a crawler, and that half looks the name up at request time. Without this line it falls
# back to a dev loopback that does not exist here, and the metadata every shared and indexed
# page carries silently drops to the branded default.
ARG EXPOSING_API_ORIGIN=http://api:8000
ENV NODE_ENV=production \
    EXPOSING_API_ORIGIN=$EXPOSING_API_ORIGIN \
    # Next listens on `localhost` unless HOSTNAME says otherwise, and inside a container
    # localhost is the container's own loopback: nginx would get connection refused
    # against a process that looks perfectly started in its own log.
    HOSTNAME=0.0.0.0 \
    PORT=3000

RUN addgroup -g 10001 -S nodejs && adduser -S -u 10001 -G nodejs nextjs

COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
