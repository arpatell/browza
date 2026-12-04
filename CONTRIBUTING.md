# Contributing

Thanks for helping improve Browza.

## Setup

You need Node.js 24 (see `.nvmrc`).

```sh
npm ci
npm run dev
```

Open the printed local address in desktop Chrome.

## Before you open a pull request

```sh
npm run typecheck
npm test
npm run build
```

CI runs the same three commands on every pull request.

## Guidelines

- Keep changes small and focused, one topic per pull request.
- Add or update a unit test in `tests/unit/` when you change logic that runs without a model.
- Don't add special cases for particular prompts. Fixes should work for every question of that kind.
- Browza must keep working offline and must not send chats anywhere. Anything new that uses the network needs a clear reason and a note in the README's Privacy section.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the app fits together.
