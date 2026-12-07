---
title: A sessão do stream é diagnosticada no servidor
author: Rafael
date: 2026-12-07
branch: main
id: l-ecd1ab4c
scope: repo
status: active
src: agent
touches:
  - server/stream.ts
  - web/playback.tsx
---

## Decided
Consulte o HEAD da mesma faixa e codec: só o cabeçalho de recusa confirma que o servidor precisa de sessão.
## Tried and ruled out
Que Tal tocou em Vite sem credenciais, inclusive após seek e com 404 do SponsorBlock.
## Watch out — Valide o iframe na origem publicada e meça a gravação após qualquer anúncio; o loopback pode receber 150.
