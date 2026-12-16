---
title: Guarde o consentimento do vídeo fora da ocorrência
author: Rafael
date: 2026-12-16
branch: main
id: l-605d5b02
scope: repo
status: active
src: agent
touches:
  - web/playback.tsx
  - web/youtube-player.tsx
---

## Decided
Tente áudio a cada ocorrência e só reutilize a autorização do dia ou da aba em falha do stream com intenção de tocar.
## Tried and ruled out
O iframe visível em 127.0.0.1 recusou a gravação; em localhost ela decodificou após salto e recarga.
## Watch out
Meça bytes da gravação de 190,021 s e sinal na origem publicada; abrir o painel não comprova som.
