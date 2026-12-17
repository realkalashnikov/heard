---
title: O disparo da mistura precisa do relógio do áudio
author: Rafael
date: 2026-12-17
branch: main
id: l-91aa86e0
scope: repo
status: active
src: agent
touches:
  - web/mix-audition.ts
  - web/playback.tsx
  - web/transition.ts
  - web/automix-plan.ts
  - web/automix.test.ts
  - web/automix.ts
---

## Decided
Dispare pela posição da mídia, agende os ganhos no Web Audio e só encurte silêncio contíguo dos dois canais.
## Tried and ruled out
requestAnimationFrame chegou a 1 Hz no Edge mesmo visível: a prévia de 0,92 s perdeu a entrada. Meça o sinal dos dois decks depois do ganho.
