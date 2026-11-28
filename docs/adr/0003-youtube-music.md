# 0003 — Catálogo musical e reprodução separados

A busca e as estantes da página inicial usam `youtubei.js` no servidor (`/api/music`), com filtros de música, artista e álbum. É um cliente não oficial; resultados variam por região e o serviço pode mudar. Variáveis opcionais (`YOUTUBE_COOKIE`, `YOUTUBE_VISITOR_DATA`, `YOUTUBE_PO_TOKEN`) permitem sessões autenticadas quando necessário.

Para reprodução, `/api/stream` resolve os fluxos apenas de áudio (`VISIONOS`, `ANDROID_VR`, `IOS`) e entrega bytes via HTTP `Range` para o motor `<audio>` unificado no cliente. Identificadores, duração e créditos vêm da busca e dos metadados do áudio; falhas não substituem uma gravação por outra.

Referências funcionais: `OnlineSearchViewModel.kt` do ArchiveTune e `web/app/src/data/music/api.ts` do OpenTune. Implementação própria. O acesso a arquivos locais continua separado.
