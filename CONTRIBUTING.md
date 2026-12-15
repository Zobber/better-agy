# Contributing

## Requirements

- Node.js 22+
- Git
- Antigravity CLI (`agy`) for `agy plugin validate --strict`

## Setup

```bash
git clone https://github.com/Zobber/better-agy.git
cd better-agy
npm run validate
npm run statusline:preview
npm run title:preview
```

## Standards

- **Zero runtime dependencies:** Use Node.js built-ins and standard OS tools only.
- **Standalone plugins:** Never import from root `lib/` inside `plugins/<name>/`.
- **Manifest parity:** Keep `marketplace.json` (`name`, `version`, `description`) aligned with each `plugins/<name>/plugin.json`, and pass `agy plugin validate --strict`.
- **Security:** Pass subprocess arguments as arrays (no shell interpolation), use atomic writes (`tmp` + `renameSync`), enforce `0600` on `settings.json`, verify workspace confinement with `fs.realpathSync`, and sanitize session IDs.
- **Hooks:** Every hook must exit `0` with `{}` on malformed stdin.

## Pull Request Checklist

- [ ] `npm run validate` passes
- [ ] `npm run statusline:preview` and `npm run title:preview` run cleanly
- [ ] Conventional Commit messages (`feat:`, `fix:`, `docs:`, `refactor:`)
- [ ] No tokens, credentials, or `.env*` files included
