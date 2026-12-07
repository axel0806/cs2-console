# cs2-console

Web console for a CS2 dedicated server: server status, start, stop, restart, RCON, matches and an audit log, behind Steam login. Built to run next to the stack in [cs2-server](https://github.com/axel0806) (Docker Compose), RCON features need an RCON endpoint. Start, stop and restart also need the local server controller from the stack.

```bash
npm ci && npm run build
npm test
```

Configuration comes from environment variables (RCON host and password, session secret, admin SteamID64). Steam sign-in lasts 30 days and renews with use. Nothing secret is stored in this repo.

## License

MIT, see [LICENSE](LICENSE).
