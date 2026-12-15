# Ativar as integrações do Heard

## Conta Heard

Em [Ajustes → Conta Heard](https://realkalashnikov.github.io/heard/?tela=ajustes), escolha **Entrar com Discord** e autorize na mesma aba. O Heard pede seu nome e identificador (`identify`). O coração da busca passa a gravar as favoritas do catálogo na sua conta. Para conferir, abra a Biblioteca, recarregue e entre com o mesmo Discord em outro navegador. Em **Sair da conta**, o Heard volta às favoritas do visitante naquele dispositivo. Playlists importadas, arquivos, histórico local e credenciais das integrações continuam no dispositivo. Para mostrar a faixa no perfil Discord, use [a integração de presença](presenca-e-controles.md) separadamente.

O servidor usa `DATABASE_URL` (ou `POSTGRES_URL`), `DISCORD_SESSION_KEY` (32 bytes aleatórios em base64url) e o callback HTTPS cadastrado em `DISCORD_REDIRECT_URI`, por padrão `https://realkalashnikov-heard.vercel.app/api/discord`. Para um Discord de desenvolvimento, cadastre o callback do seu Vite e defina o ID e a URI correspondentes. A conta funciona sem o binário Social SDK. [Identidade, sessão e retorno ao aplicativo](adr/0006-conta-heard.md).

## Last.fm

Registre **Heard** em <https://www.last.fm/api/account/create>. No projeto Vercel do Heard, configure `LASTFM_API_KEY` e `LASTFM_SHARED_SECRET` como variáveis de **Production** e publique novamente. Em desenvolvimento, use `.env.local` com `bun run dev`. Nunca use prefixo `VITE_` para o segredo.

Desde 1º de dezembro de 2026, [o Last.fm exige Pro para criar chaves novas ou ler dados pela API](https://support.last.fm/t/121188). Chaves existentes ainda podem autorizar contas, publicar *Now Playing* e enviar scrobbles sem Pro, mesmo se a assinatura usada para criar a chave expirar.

Na aba **Last.fm**, conecte e autorize a aplicação no site oficial. Na web, o callback de produção é `https://realkalashnikov-heard.vercel.app/api/lastfm`; ele volta à aba da Vercel ou do Pages que iniciou o pedido. No app nativo, volte a **Last.fm** e toque em **Já autorizei**. A fila offline pertence à conta conectada. A autorização pode ser revogada no Last.fm.

Teste com uma música com duração e artista conhecidos: tocar deve atualizar *Now Playing*, e ouvir metade da faixa ou quatro minutos (o que vier antes) deve criar um scrobble no histórico. Avançar a barra e o tempo em pausa não contam. O segredo de assinatura e a chave da sessão do Last.fm não são entregues ao navegador.

## Spotify

No Windows x64, o [portátil com o importador Spotify](https://github.com/realkalashnikov/heard/releases/tag/windows-mix-a625362) já inclui o JSON de exemplo. Extraia o ZIP e mantenha `heard.exe` e a DLL juntos. A beta.2 do instalador é anterior ao importador.

1. Em [Spotify no Heard](https://realkalashnikov.github.io/heard/?tela=integracoes/spotify), abra o JSON de playlists do pacote **Dados da conta** e escolha a sua playlist. Para experimentar sem exportar seus dados, use o [JSON de exemplo com Que Tal e Por Supuesto](exemplo-playlist-spotify.json).
2. Clique em **Buscar faixas**. Se você já importou sua cópia de uma gravação em **Biblioteca → Importar áudio**, o Heard usa o arquivo quando título, artista e álbum correspondem a uma única cópia. Para as demais, procura no catálogo. Uma falha de consulta aparece separada de uma faixa sem correspondência; as faixas encontradas continuam disponíveis.
3. Use **Tocar faixas encontradas** ou **Salvar na Biblioteca**. A fila preserva a ordem, inclusive uma segunda ocorrência da mesma música. O JSON contém referências: a disponibilidade da gravação depende da fonte de áudio.

A exportação documentada pelo Spotify fornece as faixas e a ordem, sem os pontos de corte nem os efeitos do Mix. Importar a playlist não cria exemplos de treino. Para treinar o Automix, use áudio autorizado para essa finalidade e seus próprios cortes e avaliações no Heard. [Dados exportados pelo Spotify](https://support.spotify.com/br-pt/article/understanding-my-data/) · [política para desenvolvedores](https://developer.spotify.com/policy).
