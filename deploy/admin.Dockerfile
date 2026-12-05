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
# Nothing here is a secret and nothing reads the environment at build except
# EXPOSING_API_ORIGIN, which is baked into routes-manifest.json. The console fetches
# /api relatively, so the host it is reached on is decided by nginx, not by this image.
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

ENV NEXT_TELEMETRY_DISABLED=1 \
    EXPOSING_API_ORIGIN=$EXPOSING_API_ORIGIN

RUN npm run build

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
