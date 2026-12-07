# Presença e controles do sistema

## Discord no Windows

O Heard usa o Discord Social SDK com OAuth2 (PKCE) no Windows e salva apenas o refresh token no Cofre do Windows (`Heard.DiscordSocial.RefreshToken`). Para usar um **Application ID** próprio, habilite **Public Client** na aba **OAuth2** do <https://discord.com/developers/applications>, ative o **Discord Social SDK** e adicione o redirect `http://127.0.0.1/callback`. Na página **Discord**, clique em **Conectar Discord** para abrir a autorização no navegador (ou **Reautorizar Discord** para forçar novo consentimento). Ao reabrir o app com presença ligada, a reconexão usa o token salvo em segundo plano.

## Discord no navegador

No fluxo autenticado, o navegador concede os escopos de presença e o processo do Heard usa o Social SDK para manter a conexão e publicar a atividade. O aplicativo Discord pode ficar fechado. Autorizar uma página web por OAuth2, por si só, não publica Rich Presence. Pages e Vercel não hospedam hoje um processo de presença persistente. Se esse serviço for adotado, precisa de sessão isolada por ouvinte, renovação segura do token e expiração da atividade quando o player parar de enviar estado. A confirmação de ponta a ponta exige observar a atividade com outra conta, mantendo o cliente Discord do ouvinte fechado.

## Controles do sistema

O player informa faixa, estado e posição via Media Session do navegador/WebView. Os botões de reprodução, anterior/próxima e busca dependem do suporte do sistema operacional e do host. No Android, controle com o app em primeiro plano; serviço de reprodução em segundo plano e validação em aparelho ainda não fazem parte deste build.
