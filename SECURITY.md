# Security Policy

## Supported

The latest `main` branch is the supported line. As this is a single-maintainer project, fixes land directly on `main`.

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Open a GitHub security advisory via *Report a vulnerability* on this repository, or contact the maintainer directly. Include: affected component, reproduction steps, and impact. You will get a response within a few days.

## Design posture

MockForge is explicitly **local-first**:

- All data stays in local SQLite; there is no cloud component and no telemetry.
- Provider API keys are encrypted at rest with AES-256-GCM (`mfenc-v1` envelopes) and are never returned in plaintext by the API.
- The only outbound traffic is HTTPS to the LLM endpoint(s) you configure. Point it at Ollama and the system runs fully offline.
- Docker images run non-root; health probes and graceful shutdown are wired by default.

## Scoping notes

- MockForge binds to `127.0.0.1` by default and is intended for personal use on a machine you control. It is not hardened for hostile multi-user network exposure; do not expose it to the public internet as-is.
- If you deploy it beyond localhost, put it behind authentication and TLS at your reverse proxy, and treat `MOCKFORGE_MASTER_KEY` handling (and backups of the key file) as your responsibility.
