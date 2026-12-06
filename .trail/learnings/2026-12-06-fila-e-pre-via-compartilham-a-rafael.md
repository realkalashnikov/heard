---
title: Fila e prévia compartilham a transição
author: Rafael
date: 2026-12-06
branch: main
id: l-1c2eaa15
scope: repo
status: active
src: agent
touches:
  - web/playback.tsx
  - web/transition.ts
---

## Decidido
Fila e Studio usam scheduleTransition porque cues, curvas e caudas precisam do mesmo relógio de áudio.
## Tentado e descartado
O estado visual não revela silêncio; a prévia foi verificada com 167 amostras da sobreposição.
## Atenção — medição Web Audio não substitui escuta humana nem teste do protocolo nativo.
