---
title: O palco usa o relógio da fonte e reserva o espaço do vídeo
author: Rafael
date: 2026-12-16
branch: main
id: l-debd4396
scope: repo
status: active
src: agent
touches:
  - web/now-playing.tsx
  - web/studio.tsx
  - web/stage.css
  - web/use-lyrics.ts
  - web/youtube-window.tsx
  - web/mix-visual.tsx
---

## Decided
Letras abertas por largura sem gravar preferência. Só ActiveMix mostra o indicador.
## Watch out
Guarde a posição do vídeo por layout porque um offset único cobria os versos; recalcule a rolagem até em pausa.
