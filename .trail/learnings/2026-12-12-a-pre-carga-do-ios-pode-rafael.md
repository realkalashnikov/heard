---
title: A pré-carga do iOS pode parar nos metadados
author: Rafael
date: 2026-12-12
branch: main
id: l-ca2b34c5
scope: repo
status: active
src: agent
touches:
  - "web/playback.tsx#AudioDeck.tryPlay"
  - "web/playback.tsx#AudioDeck.onLoadedMetadata"
---

Ao receber os metadados, inicie o deck com intenção de tocar porque no simulador iOS o WAV ficou 45 s em readyState=1, pausado e sem buffer. Esperar canplay antes de play() manteve a ocorrência em zero. Na recarga, respeite a pausa e eventuais pedidos de gesto.
