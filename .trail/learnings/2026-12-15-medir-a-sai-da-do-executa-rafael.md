---
title: Medir a saída do executável distribuído sem DevTools
author: Rafael
date: 2026-12-15
branch: main
id: l-213f9ee9
scope: repo
status: active
src: agent
touches:
  - web/playback.tsx
---

## Decided
Meça o player de `web/playback.tsx` por UI Automation e WASAPI no Windows porque o executável toca mesmo sem expor DevTools.
## Tried and ruled out
A falta de CDP não indica ausência de áudio: a retomada produziu RMS 0,22670.
## Watch out
Confirme silêncio na pausa e confira a chave em cópias offline do perfil de teste.
