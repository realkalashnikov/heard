# Estado da entrega · 28/11/2026

| Área | Evidência | Falta confirmar |
| --- | --- | --- |
| Last.fm | Credenciais de produção reconhecidas; token de autorização emitido; usuário confirmou conexão. Histórico, perfil, curtidas e rankings agora têm navegação própria. | Um scrobble de audição real no histórico da conta conectada. Teste unitário com sessão simulada não substitui isso. |
| Letras | Quatro adaptadores. Em desenvolvimento, *Instant Crush (feat. Julian Casablancas)* retornou 82 linhas do Deezer com palavras. A API desktop do Musixmatch emitiu token sem chave do usuário; um resultado divergente foi descartado. | Cobertura ao vivo de richsync Musixmatch e de subtítulos Letras.mus para a mesma gravação. |
| Áudio | Crossfade, automix e avanço com pré-carga exercitados no navegador com dois arquivos locais. O automix mede o nível do final onde `captureStream` existe; usa janela curta nas outras plataformas. | Medir continuidade em álbum sem pausa; não há garantia de precisão por amostra. Validar skip do SponsorBlock com segmento conhecido. |
| Stream hospedado | Para `KN-1jRlNsLs`, logs de preview da Vercel registraram `LOGIN_REQUIRED` nos três clientes (VISIONOS, ANDROID_VR, IOS). Com a mesma faixa houve resposta Range local. | Obter reprodução autorizada a partir do host antes de declarar o streaming publicado corrigido. Testar `GET` com `Range: bytes=0-255`, conferir `206`, bytes e posição avançando no navegador. |
| Nativo | Janela Windows capturada no README. Bridge do Discord compila; o SDK depende do caminho indicado em `.env.example`. | Login Discord no Windows e teste Android em aparelho físico, incluindo pausa e retorno ao app. |

**Reproduzir verificações:** `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint`, `bun test`, `bun run build`. Para interface use `bun run dev`. Use os mesmos título, artistas, duração e ID do catálogo ao consultar `/api/lyrics`; trocar a versão pode mudar a fonte escolhida. Atualize esta tabela quando o resultado observado mudar.
