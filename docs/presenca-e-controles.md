# Presença e controles do sistema

## Discord no Windows

Crie uma aplicação em <https://discord.com/developers/applications> e copie seu **Application ID**. Abra o Heard no Windows, vá a **Ajustes → Discord**, cole o ID e ative a presença. O Discord desktop precisa estar aberto. O ID é salvo no dispositivo; a presença é apagada ao pausar, parar ou fechar o app. Não publique um ID de aplicação de terceiros sem autorização.

## Controles do sistema

O player informa faixa, estado e posição via Media Session do navegador/WebView. Os botões de reprodução, anterior/próxima e busca dependem do suporte do sistema operacional e do host. No Android, controle com o app em primeiro plano; serviço de reprodução em segundo plano e validação em aparelho ainda não fazem parte deste build.
