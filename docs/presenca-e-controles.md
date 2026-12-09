# Presença e controles do sistema

## Discord no navegador

1. Abra **Discord** no [Pages](https://realkalashnikov.github.io/heard/?tela=integracoes/discord) ou na [Vercel](https://realkalashnikov-heard.vercel.app/integracoes/discord). Clique em **Conectar Discord** e autorize no navegador com a conta de quem vai ouvir. O aplicativo do Discord pode ficar fechado.
2. Em **Mostrar no perfil**, ative **Ouvindo música**. Na mesma aba, procure [Que Tal](https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal) e toque o resultado de **Marina Sena, Fleezus**. Durante a reprodução, a música tem prioridade sobre a navegação. Ao pausar, outra atividade habilitada pode tomar seu lugar; se nenhuma se aplicar, o Heard limpa a atividade.
3. **Conectado** significa que o SDK ficou pronto. **Atividade aceita pelo Discord** indica que o Discord aceitou aquela publicação. Para saber se está visível, confira o perfil por outra conta, com o compartilhamento de atividades habilitado no Discord. **Explorando o Last.fm** pode ser testado com a música pausada na tela Last.fm.

### Como funciona a sessão web

O servidor TypeScript da Vercel troca o código PKCE (`S256`, escopos `openid sdk.social_layer_presence`) e cifra os tokens no Neon. A aba guarda um identificador de sessão do Heard. Um processo Linux do SDK oficial recebe apenas o access token e mantém a conexão de presença. A aba envia um sinal a cada 20 s; o servidor encerra o processo se não receber sinal por 100 s. Ao fechar a aba ou clicar em **Desconectar**, o servidor encerra a conexão do SDK. **Desconectar** também apaga a sessão web no servidor.

Cada conexão da função pode durar até 300 s. O servidor confirma os sinais da aba. Se a conexão fechar ou ficar mais de 100 s sem responder, a aba reconecta e reenvia a atividade atual com a sessão salva. O servidor renova o token quando necessário. Uma sessão revogada, expirada ou removida exige conectar de novo. Se duas abas usarem a mesma sessão, só uma assume a conexão por vez. O Pages e a Vercel são origens diferentes: use o mesmo site para conectar, tocar e testar a retomada.

O pedido inicial de autorização vale por 10 minutos. Se demorar mais, o retorno leva de volta à integração, com a opção **Conectar Discord** para começar de novo na mesma aba. O código expirado é descartado.

**Configuração de hospedagem:** o callback é `https://realkalashnikov-heard.vercel.app/api/discord`. A função precisa de Neon, `DISCORD_SESSION_KEY` (32 bytes aleatórios em base64url), do SDK Linux e de um build com seu SHA-256 conferido. `.env.example` lista os nomes; nenhuma dessas credenciais é `VITE_`. Os builds estáticos não contêm a biblioteca do SDK.

## Discord no aplicativo

Builds que incluem o [Discord Social SDK](https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord) usam PKCE e `Client::Connect` no próprio Heard. No [Developer Portal](https://discord.com/developers/applications), habilite o Social SDK e **Public Client** para o fluxo nativo `GetToken`. Para desktop, cadastre `http://127.0.0.1/callback`; no mobile, `discord-<Application ID>:/authorize/callback`. O ID precisa coincidir com o esquema empacotado no aplicativo. O callback web, o desktop e o móvel estão cadastrados para o ID padrão do Heard.

O refresh token é salvo no Cofre do Windows ou em arquivo privado de dados do aplicativo nas outras plataformas. Reabrir o app com presença ligada reutiliza a autorização. **Desconectar** no nativo interrompe a publicação e conserva a autorização; **Opções avançadas → Autorizar novamente** permite refazer o vínculo. Builds sem SDK mostram **SDK ausente** e preservam o player. Consulte as execuções e plataformas verificadas em [Estado da entrega](estado.md).

**Verificar no app:** abra **Discord → Conectar Discord**, autorize no navegador e volte ao Heard. Com **Ouvindo música** ativo, toque a faixa pela busca. A tela de integração distingue **Conectado** de **Atividade aceita pelo Discord**; **Enviar novamente** repete a última publicação rejeitada. Em outra conta, confira o título e os artistas no perfil do ouvinte. Para testar Last.fm, pause a faixa, ative **Explorando o Last.fm** e abra essa seção. No Android ARM64 sem Discord instalado, o Chrome ficou em primeiro plano ao conectar; o endereço de retorno está registrado para o Heard. O consentimento e o retorno com uma conta real seguem pendentes.

## Controles do sistema

O player informa faixa, estado e posição via Media Session do navegador/WebView. Os botões de reprodução, anterior/próxima e busca dependem do suporte do sistema operacional e do host. No Android, controle com o app em primeiro plano; serviço de reprodução em segundo plano e validação em aparelho ainda não fazem parte deste build.
