---
title: Conserve os créditos individuais na fila e nas favoritas
author: Rafael
date: 2026-12-16
branch: main
id: l-540dbb82
scope: repo
status: active
src: agent
touches:
  - server/music.ts
  - server/account/http.ts
---

## Decided
Em songCredits preserve cada artista e ID, porque Que Tal devolve dois canais e artistId só identifica Marina.
## Tried and ruled out
Dividir por vírgulas confunde nomes compostos.
## Watch out
No álbum, a mesma faixa apareceu com outro ID e sem albumId: herde o do álbum, nunca o da playlist.
