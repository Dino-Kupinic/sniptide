<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/sniptide-readme-dark.svg">
    <img alt="Sniptide" src=".github/assets/sniptide-readme-light.svg" width="100%">
  </picture>
</p>

[![CI](https://github.com/Dino-Kupinic/sniptide/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/Dino-Kupinic/sniptide/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Dino-Kupinic/sniptide)](https://github.com/Dino-Kupinic/sniptide/releases/latest)
[![Documentation](https://img.shields.io/badge/docs-sniptide.com-blue)](https://docs.sniptide.com)
[![Sniptide MCP on mcprush](https://mcprush.com/badge/sniptide-mcp/score.svg)](https://mcprush.com/to/sniptide-mcp?ref=badge)

# Sniptide

Sniptide is an open-source pastebin you can run on your own server. Share code and configs in
multi-file pastes, then choose who can open each link and when it expires.

Group snippets you reuse in collections, sync a project’s `.env` file, and give coding agents
access to your snippets through the MCP server.

Open [Sniptide Cloud](https://app.sniptide.com) to get started, or run Sniptide on your own server.

## Self-host Sniptide

### Install with one command

This is the recommended way to self-host Sniptide. On a Linux server with Docker and the Docker
Compose plugin, run:

```bash
curl -fsSL https://sniptide.com/install.sh | sh
```

The script asks for your domain, generates the secrets, starts Sniptide and Postgres with Docker
Compose, serves your domain over HTTPS through the bundled Caddy proxy, and closes sign-up once
your account exists. Run it again from the same parent folder (or pass `--dir <path>`) to upgrade.
To install Docker first, run `curl -fsSL https://get.docker.com | sh`.

To skip the questions, pass the domain:

```bash
curl -fsSL https://sniptide.com/install.sh | sh -s -- --domain paste.example.com --yes
```

The [install script guide](https://docs.sniptide.com/self-hosting/install-script) lists every
option and what the script writes.

### Install by hand

Set up Docker Compose yourself when you want to manage the files directly or try Sniptide on your
own machine:

```bash
git clone https://github.com/Dino-Kupinic/sniptide.git
cd sniptide
printf 'BETTER_AUTH_SECRET=%s\nBETTER_AUTH_URL=http://localhost:3000\n' "$(openssl rand -hex 32)" > .env
docker compose up -d
```

Open [localhost:3000](http://localhost:3000) and create an account.
On a server, replace `BETTER_AUTH_URL` with `SNIPTIDE_DOMAIN=<your-domain>` and add
`COMPOSE_PROFILES=proxy` and `SNIPTIDE_BIND=127.0.0.1` so public traffic goes through Caddy over HTTPS.
See the [self-hosting guide](https://docs.sniptide.com/self-hosting) for Docker without Compose,
Coolify, configuration, backups and upgrades.

The official Docker image supports AMD64 and ARM64 at `ghcr.io/dino-kupinic/sniptide`.

## Connect a coding agent

Add the MCP server to Claude Code. For Sniptide Cloud, use the address below. For a self-hosted
instance, replace `https://app.sniptide.com` with your instance address.

```bash
claude mcp add --transport http sniptide https://app.sniptide.com/api/mcp
```

Then start Claude Code, type `/mcp`, choose `sniptide` and pick **Authenticate** to open the browser.

For a client without OAuth, create a token in **Settings** > **API tokens** and pass it with `--header "Authorization: Bearer $SNIPTIDE_TOKEN"`.

The [MCP guide](https://docs.sniptide.com/mcp) covers Cursor and a local server, and the [CLI](https://docs.sniptide.com/cli) installs a collection as an agent skill.
## Documentation

- [User guide](https://docs.sniptide.com)
- [CLI](https://docs.sniptide.com/cli), [MCP server](https://docs.sniptide.com/mcp) and [SDKs](https://docs.sniptide.com/sdks)
- [Self-hosting](https://docs.sniptide.com/self-hosting)
- [Security and threat model](https://docs.sniptide.com/security) and [vulnerability reporting](SECURITY.md)
- [Development](docs/development.md) and [contributing](CONTRIBUTING.md)
- [Operations and scaling](docs/scaling.md)

The API reference is available at `/docs/api` on your instance.

## License

The app and UI are licensed under [AGPL-3.0-only](LICENSE). The client packages and shared
contracts are licensed under MIT. See [Licensing](LICENSING.md) for the package list.
