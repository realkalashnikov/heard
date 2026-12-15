---
title: Medir a faixa inteira além do salto no pacote Windows
author: Rafael
date: 2026-12-15
branch: main
id: l-25607a82
scope: repo
status: active
src: agent
touches:
  - scripts/check-windows-package.py
---

## Decided
Em `scripts/check-windows-package.py`, compare régua e RMS WASAPI por toda a faixa: um teste perdeu o progresso aos 88 s apesar do salto aprovado.
## Tried and ruled out
Medir três trechos não confirma os 190 s contínuos.
## Watch out
Selecione Sem intervalo, desative SponsorBlock e use o número de canais da saída padrão.
