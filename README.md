# cs2-console

Web console for a CS2 dedicated server: server status, restart, RCON, matches and an audit log, behind Steam login. Built to run next to the stack in [cs2-server](https://github.com/axel0806) (Docker Compose), but it only needs an RCON endpoint.

```bash
npm ci && npm run build
npm test
```

Configuration comes from environment variables (RCON host and password, session secret, admin SteamID64). Nothing secret is stored in this repo.

## License

MIT, see [LICENSE](LICENSE).
