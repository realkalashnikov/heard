# Fontes para a mesma gravação

**Que Tal — Marina Sena, Fleezus**, de *Vício Inerente*: ISRC `BCMA52300010`; a gravação medida dura 190,021 s. O [lançamento oficial](https://marinasena.lnk.to/VicioInerente) aponta para vários serviços. Uma ficha de catálogo permite conferir a identidade; a disponibilidade do áudio é verificada à parte.

| Fonte | Resultado para esta faixa |
| --- | --- |
| [YouTube Music](https://music.youtube.com/watch?v=c-sSVY8axz8) | A gravação tocou no [pacote público para Windows x64](estado.md#que-tal-no-pacote-público-para-windows), em Vite e no app de teste para Android. Na Vercel, o provedor exigiu sessão. A web lembra a autorização do [miniplayer](estado.md#miniplayer-do-youtube) pelo dia ou pela aba. |
| [TIDAL](https://tidal.com/track/289887156) | O catálogo público confirma os dois artistas e o mesmo ISRC. O player incorporado oferece login para reprodução integral. |
| [Apple Music](https://music.apple.com/br/song/que-tal/1683025984) | A ficha identifica os dois artistas. O selo de Atmos encontrado pertence ao **álbum** e não identifica a mixagem da faixa. O [MusicKit](https://developer.apple.com/musickit/) requer credenciais de desenvolvedor e autorização de um assinante para reprodução integral. |
| [Deezer](https://api.deezer.com/track/2243385947) | Mesma gravação e ISRC; a API pública fornece prévia. |
| [Audiomack](https://audiomack.com/marina-sena/song/que-tal) | Gravação publicada pela artista. O serviço informou que o titular não a disponibilizou na região do teste. |
| [SoundCloud](https://soundcloud.com/marinasena-music/que-tal) | O player oficial identificou `BCMA52300010` e 190,041 s, informou indisponibilidade no país do teste e permaneceu em 0:00. |
| [Spotify](https://open.spotify.com/album/13TC44Gy2ClqvvwxGOQ6pr) e [Amazon Music](https://music.amazon.com.br/albums/B0C2SLSV3N) | Constam no lançamento oficial; nenhum dos dois foi validado como fonte integral dentro do Heard. |

## Fornecer uma edição integral para a busca

Quem administra o Heard pode configurar `HEARD_LICENSED_AUDIO` **no servidor** com gravações autorizadas para essa distribuição. Use o ID exato do resultado, não o nome da música. A forma do JSON está em `.env.example`. Cada entrada tem `stereo` e, opcionalmente, `atmos`. Use objetos HTTPS imutáveis, com `HEAD` (`Content-Length`, `Content-Type: audio/…`) e `Range` retornando `206` com o intervalo real. URLs e credenciais da origem não são enviadas ao catálogo. Só configure conteúdo autorizado para o público e os territórios onde será servido.

Para a edição `atmos`, o servidor verifica a extensão JOC na descrição da faixa de áudio do MP4. A seleção automática dessa edição requer que `MediaCapabilities.decodingInfo` reconheça `spatialRendering` e indique suporte. Se a saída for indeterminada ou a edição espacial não for verificada, o player pede o estéreo. Ouvintes podem selecionar seu próprio M4A JOC; nesse caso o sistema decide como renderizá-lo. Não há conversão de estéreo em Atmos.

**Repetir a medição:** `python scripts/check-que-tal.py --trace` exercita o Pages com perfil limpo e mede bytes decodificados e sinal antes e depois da régua e da recarga. `--url` seleciona outro ambiente. `--file CAMINHO` testa separadamente um arquivo completo fornecido pelo ouvinte. A [amostra oficial da Apple](https://devstreaming-cdn.apple.com/videos/streaming/examples/adv_dv_atmos/main.m3u8) foi usada apenas para verificar JOC; ela não contém **Que Tal**.
