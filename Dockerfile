# The hosted site: one container that serves the page, runs a village for each visitor who
# starts one, and keeps one Solana validator that they all settle on, stopped when nobody is
# playing (server.mjs, MANAGED_VALIDATOR). MAX_GAMES caps how many villages run at once.
#   docker build -t settlers . && docker run -p 8787:8787 settlers
# On ARM, Anza ships no Linux build, so the validator is compiled from source (about an hour).
# --build-arg AGAVE_ARM64=<image with /out/solana*> skips that.
ARG AGAVE_ARM64=agave-arm64-build

FROM rust:1.84.1-bookworm AS agave-arm64-build
RUN apt-get update && apt-get install -y --no-install-recommends clang libclang-dev llvm libudev-dev libssl-dev pkg-config protobuf-compiler libprotobuf-dev cmake zlib1g-dev \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 -b v2.2.20 https://github.com/anza-xyz/agave.git /agave
WORKDIR /agave
RUN cargo build --release --bin solana-test-validator --bin solana --bin solana-keygen \
 && mkdir /out && cp target/release/solana-test-validator target/release/solana target/release/solana-keygen /out/ \
 && rm -rf target

FROM ${AGAVE_ARM64} AS agave-arm64

FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates bzip2 python3 procps \
 && rm -rf /var/lib/apt/lists/*

# The validator and its CLI. Agave 3 and later refuse to start without io_uring, which this
# kind of host does not allow a container (the panic is `assertion failed: io_uring_supported()`);
# 2.2 is the newest release line that runs here. It ships the classic SPL Token program and
# loads SBPF v0 only, which is why the program is shipped prebuilt in that format (below) and
# why purse transactions ask for a bigger compute budget (backend/src/chain.mjs).
ENV HOME=/root
ENV PATH="/root/.local/share/solana/install/active_release/bin:${PATH}"

FROM base AS solana-amd64
RUN sh -c "$(curl -sSfL https://release.anza.xyz/v2.2.20/install)"

FROM base AS solana-arm64
COPY --from=agave-arm64 /out/ /usr/local/bin/

FROM solana-${TARGETARCH}
# The keeper's keypair (chain.mjs reads ~/.config/solana/id.json). It only ever signs on the
# container's own throwaway validator.
RUN solana-keygen new --no-bip39-passphrase --silent -o /root/.config/solana/id.json

WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
RUN npm --prefix backend ci --omit=dev --no-audit --no-fund
COPY web/package.json web/package-lock.json web/
RUN npm --prefix web ci --no-audit --no-fund
COPY . .
# chain/target is a build output and is not in the repo: the program and its IDL are shipped
# prebuilt in chain/prebuilt. Rebuild them after any change to lib.rs:
#   cd chain/programs/chain && cargo build-sbf --arch v0 --sbf-out-dir ../../prebuilt
#   cp chain/target/idl/chain.json chain/prebuilt/chain.json
RUN npm --prefix web run build \
 && mkdir -p chain/target/deploy chain/target/idl \
 && cp chain/prebuilt/chain.so chain/target/deploy/chain.so \
 && cp chain/prebuilt/chain.json chain/target/idl/chain.json

# No API key lives here: a visitor pastes one for their own run, or plays the free scripted
# village. A run on a key stops at MAX_ROUNDS; a scripted one goes on while its page is open. 200ms
# slots let the chain keep up with a scripted village at top speed. Villages stop when free disk
# falls under DISK_LOW_MB, because the validator's ledger grows for as long as anybody plays.
ENV HOSTED=1 MANAGED_VALIDATOR=1 MAX_ROUNDS=100 KEEP_RUNS=3 MAX_GAMES=8 OPEN_BROWSER=0 AGENTS=30 PROVIDER=stub TICKS_PER_SLOT=32 DISK_LOW_MB=5000 NODE_ENV=production
EXPOSE 8787
CMD ["node", "backend/src/server.mjs"]
