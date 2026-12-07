---
title: Retomar a sessão pausada exige preparar o iframe sem seek
author: Rafael
date: 2026-12-07
branch: main
id: l-00458094
scope: repo
status: active
src: agent
touches:
  - web/youtube-player.tsx
---

## Decided
Prepare a posição pausada com cueVideoById porque seekTo pode iniciar o iframe antes do gesto de retomada.
## Tried and ruled out
O relógio restaurado não comprova reprodução: na Vercel a confirmação foi o avanço com novos bytes de áudio após o clique.
## Watch out — Aguarde a gravação; anúncios têm outro relógio.
