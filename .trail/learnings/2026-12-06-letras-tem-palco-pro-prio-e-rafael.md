---
title: Letras tem palco próprio e o deck sobrevive à navegação
author: Rafael
date: 2026-12-06
branch: main
id: l-e8155137
scope: repo
status: active
src: agent
touches:
  - web/studio.tsx
  - web/playback.tsx
  - web/transition.ts
---

## Decided
O deck fica fora das rotas porque desmontá-lo interrompe o áudio; a sessão retém a busca pendente até os metadados.
## Tried and ruled out
Anexar a mídia ao grafo suspenso é incorreto porque silencia reprodução já permitida pelo navegador.
## Watch out — Redução vocal é preferência local e sobrevive à tela, à faixa e à recarga.
