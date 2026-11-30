# cadeom self-hosted deployment

The `cadeom/UnlikeOtherAuthenticator` fork deploys three isolated provider instances through
`.github/workflows/deploy-cadeom.yml`:

| GitHub environment | Provider origin                   | Host stack       | Consuming product linkage |
| ------------------ | --------------------------------- | ---------------- | ------------------------- |
| `dev`              | `https://dev-auth.cadeom.com`     | `uoa-dev`        | cadeom dev only           |
| `staging`          | `https://staging-auth.cadeom.com` | `uoa-staging`    | Not linked                |
| `production`       | `https://auth.cadeom.com`         | `uoa-production` | Not linked                |

The upstream `.github/workflows/deploy-main.yml` is guarded so it can run only in
`UnlikeOtherAI/UnlikeOtherAuthenticator`; the cadeom fork cannot target the upstream Google Cloud
project, database or domain.

## GitHub environment secrets

Each environment holds the same three names with its own values:

- `UOA_DEPLOY_HOST`
- `UOA_DEPLOY_KNOWN_HOSTS`
- `UOA_DEPLOY_SSH_KEY`

It also holds the runtime inputs under their application names:

- `SHARED_SECRET`
- `ADMIN_ACCESS_TOKEN_SECRET`
- `CONFIG_SIGNING_PRIVATE_JWK`
- `POSTGRES_ROOT_PASSWORD`
- `UOA_APP_DB_PASSWORD`
- `UOA_ADMIN_DB_PASSWORD`
- `EMAIL_PROVIDER`
- `EMAIL_FROM`
- `EMAIL_REPLY_TO`
- SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`
- or SendGrid: `SENDGRID_API_KEY`

The non-secret environment variable `ADMIN_REGISTRATION_ENABLED` defaults to `false`. An operator
sets it to `true` only while the allowlisted initial administrator completes verified email/password
registration, then returns it to `false` and redeploys.

The private key belongs only to that environment's forced-command deploy account. It is not a
personal operator key and cannot obtain an interactive shell.

## Runtime secret custody

Runtime values originate as encrypted GitHub environment secrets. The workflow derives the public
JWKS and signed, registration-disabled Admin config from the private config-signing JWK, transports
the runtime environment only inside the live SSH stream, and installs it as
`/srv/uoa-<environment>/deploy/server/.env`, owned by root with mode `0600`. It is never uploaded as
an Actions artifact or printed. Generate independent secrets and signing keys for every
environment. The signed Admin config enables only `email_password`; Google is disabled.
`ADMIN_BOOTSTRAP_EMAILS` is pinned to `jeromej@cadeom.com` before the first admin login. While the
registration gate is open, the API additionally enforces that exact email allowlist; another
`cadeom.com` address cannot create an Admin identity.

The environment file must never be committed. The deployment receiver refuses to start without it.

## Trusted receiver installation

For each environment, an operator reviews a merged release, generates a dedicated Ed25519 key,
then runs the root-owned installer with the public key:

```bash
sudo deploy/server/install-trusted-deploy dev /tmp/uoa-dev-deploy.pub
```

The installer creates `uoa-<environment>-deploy`, a forced command, a single-command sudo rule,
root-owned Compose/Caddy/PostgreSQL bootstrap files, and no general remote shell capability.

## Release and rollback

The workflow sends a two-file deployment bundle containing the `git archive` and mode-`0600`
runtime environment. The receiver rejects unexpected paths and links, verifies the commit identity,
builds an image labelled with that 40-character SHA, starts the isolated database, runs migrations
during API startup, verifies `/health`, validates and reloads Caddy, and retains the previous image
and environment for rollback. Caddy is changed only after the new API is healthy.

Deployments are manual, main-branch-only and limited to the cadeom release owners. Development is
integrated first. Staging and production remain standalone providers until their separate cutovers
are reviewed and approved.
