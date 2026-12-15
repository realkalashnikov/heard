---
title: Identifique o seletor JSON da WebView2 pela janela proprietária
author: Rafael
date: 2026-12-15
branch: main
id: l-c5c68fac
scope: repo
status: active
src: agent
touches:
  - scripts/check-windows-package.py
---

## Decided
Use a janela proprietária do Heard para reconhecer o seletor de arquivos da WebView2.
## Tried and ruled out
Filtrar pelo PID do executável ignora o diálogo do subprocesso.
## Watch out
Após abrir o arquivo, confira a visibilidade pelo handle: o elemento de acessibilidade já pode ter sido destruído.
