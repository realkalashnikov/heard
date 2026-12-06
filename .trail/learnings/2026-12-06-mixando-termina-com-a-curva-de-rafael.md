---
title: Mixando termina com a curva de áudio
author: Rafael
date: 2026-12-06
branch: main
id: l-c06bcf1c
scope: repo
status: active
src: agent
touches:
  - web/playback.tsx
  - web/transition.ts
---

## Decided
Use `duration` e `elapsed()` de `scheduleTransition` e limpe a capa e o indicador em `handedOff`, porque a cauda de FX pode continuar até `finished`.
## Tried and ruled out
`lastMix` registra uma receita anterior e não delimita a sobreposição atual.
## Watch out — Use chaves da fila: duas ocorrências vizinhas podem ter o mesmo ID e a mesma capa.
