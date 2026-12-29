# Keep the OTP major aligned with .tool-versions; build and run on Debian bookworm.
ARG ELIXIR_VERSION=1.20.5
ARG OTP_VERSION=28.3.3
FROM node:24-bookworm-slim AS node
FROM hexpm/elixir:${ELIXIR_VERSION}-erlang-${OTP_VERSION}-debian-bookworm-20261104-slim@sha256:73b445e0957bb0719ac8e89aec76eb712750f0f369c6de50bc61f0129e59d2cb AS build

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential git cmake curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
# Debian bookworm's nodejs package is too old for Hologram; use Node 24.
COPY --from=node /usr/local/bin/ /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules/ /usr/local/lib/node_modules/
RUN node --version && npm --version
ENV MIX_ENV=prod
WORKDIR /app
RUN mix local.hex --force && mix local.rebar --force
COPY mix.exs mix.lock ./
COPY config config
RUN mix deps.get --only prod && mix deps.compile
# The Mix downloader limits TLS chain depth to two, which can reject GitHub's
# certificate chain. Verify the same standalone CLI with curl and release hashes.
ARG TAILWIND_VERSION=4.1.12
RUN case "$(dpkg --print-architecture)" in \
      amd64) arch=x64; sha=5eeee66ea237eae9a160fa3314fd0cf76ab993551a99fafb16fa1db6c6b90289 ;; \
      arm64) arch=arm64; sha=181332974fff1b3423ad75d6a2f1d09adf1ca63eb1324db0afbc4c30ff1ad086 ;; \
      *) exit 1 ;; \
    esac && \
    curl -fsSL "https://github.com/tailwindlabs/tailwindcss/releases/download/v${TAILWIND_VERSION}/tailwindcss-linux-${arch}" -o /usr/local/bin/tailwindcss && \
    echo "$sha  /usr/local/bin/tailwindcss" | sha256sum -c - && \
    chmod 0755 /usr/local/bin/tailwindcss
COPY assets assets
COPY priv priv
COPY lib lib
# compile includes Hologram's compiler (and its npm assets), BEFORE digest/release.
RUN mix compile && mix assets.setup && mix assets.deploy && mix release

FROM debian:bookworm-slim AS run
RUN apt-get update && apt-get install -y --no-install-recommends \
    libstdc++6 libncurses6 openssl ca-certificates locales \
    && rm -rf /var/lib/apt/lists/* \
    && sed -i '/en_US.UTF-8/s/^# //g' /etc/locale.gen && locale-gen
# Hologram detects a release as dev unless its runtime environment is explicit.
ENV LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 PHX_SERVER=true HOLOGRAM_ENV=prod
WORKDIR /app
COPY --from=build --chown=nobody:nogroup /app/_build/prod/rel/review_project ./
# Database-only trust anchor, deliberately outside the OS trust store and immutable
# to the runtime user. DATABASE_SSL remains opt-in.
COPY --chmod=0444 priv/certificates/supabase-root-ca.crt /app/certificates/supabase-root-ca.crt
RUN chmod 0555 /app/certificates
ENV DATABASE_CA_CERT_FILE=/app/certificates/supabase-root-ca.crt
# Public ICE metadata only; never copy the TURN shared secret into an image.
COPY --chmod=0444 priv/conference/staging-ice.json /app/conference/staging-ice.json
# Root-owned parent is traversable by nobody, not writable by the application.
# Fly-injected file ownership/mode must be verified separately before deployment.
RUN chmod 0555 /app/conference && mkdir -p /app/secrets && chmod 0755 /app/secrets
USER nobody
EXPOSE 8080
CMD ["/app/bin/review_project", "start"]
