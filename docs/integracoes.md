# Ativar as integrações do Heard

## Last.fm

Registre **Heard** em <https://www.last.fm/api/account/create>. No projeto Vercel do Heard, configure `LASTFM_API_KEY` e `LASTFM_SHARED_SECRET` como variáveis de **Production** e publique novamente. Em desenvolvimento, use `.env.local` com `bun run dev`. Nunca use prefixo `VITE_` para o segredo.

Desde 1º de dezembro de 2026, [o Last.fm exige Pro para criar chaves novas ou ler dados pela API](https://support.last.fm/t/121188). Chaves existentes ainda podem autorizar contas, publicar *Now Playing* e enviar scrobbles sem Pro, mesmo se a assinatura usada para criar a chave expirar.

Na aba **Last.fm**, conecte e autorize a aplicação no site oficial. Na web, o callback de produção é `https://realkalashnikov-heard.vercel.app/api/lastfm`; ele volta à aba da Vercel ou do Pages que iniciou o pedido. No app nativo, volte a **Last.fm** e toque em **Já autorizei**. A fila offline pertence à conta conectada. A autorização pode ser revogada no Last.fm.

Teste com uma música com duração e artista conhecidos: tocar deve atualizar *Now Playing*, e ouvir metade da faixa ou quatro minutos (o que vier antes) deve criar um scrobble no histórico. Avançar a barra e o tempo em pausa não contam. O segredo de assinatura e a chave da sessão do Last.fm não são entregues ao navegador.

## Spotify

Em **Spotify**, escolha o JSON de playlists extraído do pacote **Dados da conta**, selecione a playlist, busque as faixas e salve na **Biblioteca**. O Heard preserva ordem e duplicatas e mostra o que não conseguiu resolver. Esse formato fornece a lista de faixas; cues e efeitos do Spotify Mix não são importados.
