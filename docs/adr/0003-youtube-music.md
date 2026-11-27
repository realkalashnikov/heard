# 0003 — Catálogo musical e reprodução separados

A busca anônima usa `youtubei.js` no servidor, com filtros de música, artista e álbum. É um cliente não oficial; resultados variam por região e o serviço pode mudar. O navegador reproduz pelo player incorporado oficial, visível, com controles do YouTube. Não há proxy de mídia. Identificadores, duração e créditos vêm da busca; falhas de incorporação não substituem a gravação por outra.

Referências funcionais: `OnlineSearchViewModel.kt` do ArchiveTune e `web/app/src/data/music/api.ts` do OpenTune. Implementação própria. O acesso a arquivos locais continua separado.
