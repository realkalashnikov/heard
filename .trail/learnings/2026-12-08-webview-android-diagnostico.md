# Meça a gravação na WebView de diagnóstico do APK
## Decided
Use Playwright via ADB com `connect_over_cdp(..., no_defaults=True)`; compare bytes, duração e chave da ocorrência antes e depois da recarga.
## Tried and ruled out
O CDP padrão tentou `Browser.setDownloadBehavior`, indisponível na WebView Android. Um `CARGO_TARGET_DIR` exclusivo do worktree garantiu a geração de `TauriActivity.kt`.
