# Presença e controles do sistema

## Discord no Windows

O Heard usa o Discord Social SDK com OAuth2 (PKCE) no Windows e salva apenas o refresh token no Cofre do Windows (`Heard.DiscordSocial.RefreshToken`). Para usar um **Application ID** próprio, habilite **Public Client** na aba **OAuth2** do <https://discord.com/developers/applications> e adicione o redirect `http://127.0.0.1/callback`. Em **Ajustes → Discord**, cole o ID e clique em **Conectar Discord**. A presença é apagada ao pausar, parar ou fechar o app, e a autorização pode ser revogada em **Desconectar e remover autorização**. Não publique um ID de aplicação de terceiros sem autorização.

## Controles do sistema

O player informa faixa, estado e posição via Media Session do navegador/WebView. Os botões de reprodução, anterior/próxima e busca dependem do suporte do sistema operacional e do host. No Android, controle com o app em primeiro plano; serviço de reprodução em segundo plano e validação em aparelho ainda não fazem parte deste build.
