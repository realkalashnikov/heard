# 0002 — Streaming de áudio direto

O Heard reproduz faixas do YouTube Music diretamente por um elemento `<audio>` sem área de vídeo visível. O endpoint `/api/stream` resolve a faixa de áudio (Opus `itag 251` ou AAC `itag 140` para Safari/WebKit) no servidor e faz proxy de cabeçalhos `HEAD` e intervalos HTTP `Range` (`206 Partial Content`, limitados a 1 MB por resposta para compatibilidade serverless).

Isso elimina o miniplayer IFrame e anúncios de vídeo, mantém busca de tempo instantânea, garante compatibilidade nativa no navegador e no Tauri sem extensões, e habilita o salto automático de segmentos do SponsorBlock com base na duração real dos metadados do áudio carregado. A fila e os arquivos locais permanecem no dispositivo.
