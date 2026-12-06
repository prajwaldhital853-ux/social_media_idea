# The staff console: the Next.js app at admin/, on the same box as the API it drives.
#
#   docker build -f deploy/admin.Dockerfile -t exposing-admin .
#
# Same shape as web.Dockerfile, and the same three stages, because the two apps are the
# same framework with the same problem: standalone output, .next/static and public/
# copied in by hand, and a listen address that is not loopback.
#
# The difference is where the app sits. admin/ has its own package.json and lockfile, so
# its dependency tree is unrelated to the member site's, and `COPY admin/ ./` puts it at
# the working directory root rather than a subdirectory of it. That matters: Next writes
# .next/standalone relative to the directory it finds as the project root, and a root
# detected one level up produces a standalone tree with an extra folder in front of
# server.js, which the runner stage below then copies into the wrong place and the
# container starts by failing to find server.js.
#
# EXPOSING_API_ORIGIN is baked into routes-manifest.json, and the Sentry rows decide
# whether the SDK is compiled in at all: an empty DSN leaves the bundle exactly as
# plain as it was. The auth token is the one secret here, and it arrives as a mounted
# secret for the build step rather than as an argument, so it never lands in
# `docker image history` or in a layer.
FROM node:20-alpine AS deps
WORKDIR /app

COPY admin/package.json admin/package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:20-alpine AS build
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY admin/ ./

# The rewrite destinations in routes-manifest.json are written at build and never
# re-read, so this is a build argument and not container environment. nginx answers
# /api on this hostname before Node sees it; the value here is what the proxy rules
# say for the requests that reach Node directly.
ARG EXPOSING_API_ORIGIN=http://api:8000
# A browser bundle is compiled once, so turning reporting off is a rebuild rather than
# a row to flip. Empty means the SDK is not in the bundle at all.
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG SENTRY_RELEASE=
ARG EXPOSING_ENV=production

ENV NEXT_TELEMETRY_DISABLED=1 \
    EXPOSING_API_ORIGIN=$EXPOSING_API_ORIGIN \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_EXPOSING_ENV=$EXPOSING_ENV \
    EXPOSING_ENV=$EXPOSING_ENV \
    SENTRY_RELEASE=$SENTRY_RELEASE

# Same rule as the member image: mounted for this one RUN, so the token that files the
# source maps is not left in the image. No file means no upload, and next.config.js
# compiles the whole reporting half out rather than failing the build.
RUN --mount=type=secret,id=sentry_auth \
    SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth 2>/dev/null || true)" npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000

RUN addgroup -g 10001 -S nodejs && adduser -S -u 10001 -G nodejs nextjs

COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
