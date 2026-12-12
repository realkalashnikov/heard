---
title: Autorização no celular preserva a WebView do player
author: Rafael
date: 2026-12-12
branch: main
id: l-50cf3ec0
scope: repo
status: active
src: agent
touches:
  - "web/external.ts#openExternalUrl"
  - "web/account.ts#login"
  - "src-tauri/src/lib.rs#open_external_url"
---

Use open_external_url na abertura e na reabertura porque window.open substituiu o player por discord.com/login no APK sem SDK. Confira o navegador em primeiro plano e a mesma WebView ao voltar; sem consentimento a consulta deve continuar pendente.
