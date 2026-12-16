---
title: Meça a troca em cada saída depois do ganho
author: Rafael
date: 2026-12-16
branch: main
id: l-e64ea8bb
scope: repo
status: active
src: agent
touches:
  - web/playback.tsx
  - scripts/check-spotify-mix.py
---

## Decided
Use readOutputRms nos dois decks para provar sobreposição, pois o relógio também avança com ganho zero.
## Tried and ruled out
Uma única leitura do novo medidor deu zero até em FLAC contínuo: aguarde uma janela de renderização.
## Watch out — Confirme a chave da ocorrência depois de dois cliques, inclusive em A/B/A.
