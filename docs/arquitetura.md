# Onde uma mudança entra

| Fluxo | Caminho | Contrato que deve sobreviver |
| --- | --- | --- |
| Buscar e tocar | `web/studio.tsx` → `web/music.tsx` → `/api/music` → `server/music.ts` | O mesmo `Entry` identifica a gravação em busca, biblioteca e fila. Artistas e álbuns abrem coleções. |
| Ouvir e avançar | `web/playback.tsx`, `web/transition.ts` | `useQueue` identifica **ocorrências** por chave, inclusive para duas cópias da mesma faixa. O deck lê arquivos do IndexedDB ou `/api/stream`. Preparar a próxima faixa não inicia escuta. |
| Buscar e pintar versos | `server/lyrics.ts` → `packages/core/src/lyrics.ts` → `web/lyrics.tsx` | Os provedores entregam segundos desde o início da gravação. O relógio é `audio.currentTime`. Ordem: palavras reais, linhas temporizadas, texto. |
| Registrar escuta | `web/lastfm.tsx`, `web/scrobbles.ts`, `packages/lastfm/src/listen.ts`, `server/lastfm.ts` | Autorização e assinatura no servidor. A fila de envios pertence à conta. Pulando para o fim não se ganha tempo ouvido. |
| Publicar atividade | `web/presence.tsx` → `src-tauri/src/discord.rs` → `discord_social.cpp` | Social SDK com OAuth2 PKCE no Windows. Pausa, fim e saída limpam a atividade. [Configuração](presenca-e-controles.md). |

**Ambientes.** Vite monta os handlers de `server/` como middleware. Na Vercel, `api/` exporta os mesmos handlers. Pages e o app instalado usam o backend hospedado (`web/music.tsx`); a UI do Tauri vem do mesmo build de `web/`. `.env.example` lista configuração; `VITE_` é público. Um sucesso em localhost não valida a rede de saída da função na Vercel.

**Decisões:** [áudio local](adr/0001-player-local.md), [streaming](adr/0002-streaming.md), [catálogo](adr/0003-youtube-music.md), [histórico da interface](adr/0004-interface.md), [Last.fm](adr/0005-lastfm.md). Referência de interoperabilidade: `andrey-v3-ref/NodeLink/src/lyrics/musixmatch.ts` usa o serviço desktop; o checkout irmão `andrey/apps/nodelink` tem outra versão. Nenhum dos dois é dependência de execução.
