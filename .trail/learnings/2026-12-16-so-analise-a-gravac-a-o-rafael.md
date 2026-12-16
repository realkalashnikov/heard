---
title: Só analise a gravação depois do último intervalo
author: Rafael
date: 2026-12-16
branch: main
id: l-398e5a94
scope: repo
status: active
src: agent
touches:
  - web/analysis-audio.ts
  - web/automix.ts
  - web/playback.tsx
  - server/stream.ts
---

## Decided
Monte os intervalos contíguos antes de decodificar; sem plano, aguarde ended em vez de impor FX.
## Watch out
No Edge, decodeAudioData aceitou só o primeiro MiB do WAV de 52 s como 23,776 s. Confira a duração real e o total do Content-Range.
