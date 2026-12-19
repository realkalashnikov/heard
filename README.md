# Heard

**[Heard beta.4 · downloads](https://github.com/realkalashnikov/heard/releases/tag/v0.1.0-beta.4)** · [Ajustes → Atualizações no Windows](docs/atualizacoes-windows-beta4.webp). Abra o pacote da beta.4 sobre a instalação anterior. Para as versões seguintes, o app consulta ao iniciar e a cada 30 minutos. Escolha **Baixar e instalar** quando quiser interromper a reprodução. No Android, autorize esta fonte se solicitado, volte ao Heard, toque em **Continuar** e confirme no instalador do sistema. O Windows usa o instalador mesmo quando iniciado pelo portátil.

**[Heard beta.3](https://github.com/realkalashnikov/heard/releases/tag/v0.1.0-beta.3)** · [Android ARM64 · APK](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/Heard_0.1.0-beta.3_android-arm64.apk) · [Windows x64 · instalador](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/Heard_0.1.0-beta.3_x64-setup.exe) ou [portátil](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/Heard_0.1.0-beta.3_x64-portable.zip) · Linux x64 [AppImage](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/Heard_0.1.0-beta.3_amd64.AppImage) ou [deb](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/Heard_0.1.0-beta.3_amd64.deb) · [SHA-256](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.3/SHA256SUMS.txt)

No Android 7 ou superior, abra o APK sobre a beta.2 oficial e confirme **Atualizar**, sem desinstalar. A partir da beta.3, [Ajustes → Atualizações](docs/atualizacoes-windows-beta3.webp) consulta as publicações ao abrir e a cada 30 minutos. Você escolhe baixar pelo navegador e abre o pacote para instalar. O portátil oferece o instalador do Windows; para continuar usando o portátil, extraia o ZIP da nova versão. Estes pacotes de teste não incluem o Discord Social SDK.

**[Transition Studio](https://realkalashnikov-heard.vercel.app/studio)** · [Desktop](docs/studio-report.webp) · [Celular](docs/studio-report-mobile.webp). Escolha **Sugerir próxima faixa** para comparar até cinco gravações. **Modelo e treino** mostra a versão ativa, as métricas de validação, seus votos e o histórico público de treinos. Usar uma sugestão altera o deck B da prévia, sem reorganizar a fila.

**[Automix na fila](docs/automix-saida.webp)** · Se a primeira música já está acabando suavemente e a próxima começa forte, o Heard reduz só a saída para preservar o início da próxima. [Abrir o Transition Studio](https://realkalashnikov-heard.vercel.app/studio).

**[Minhas transições](docs/mix-memory.webp)** · Em [Ajustes → Reprodução](https://realkalashnikov-heard.vercel.app/ajustes), salve uma passagem, edite a nota ou indique o que melhorar. O coração da transição é independente do coração da música. Histórico e personalização ficam neste dispositivo, separados por perfil.

**[Avalie a passagem](docs/feedback.webp)** depois de uma mistura do Automix na barra ou em Tocando agora. A última avaliação pendente também fica em [Ajustes](https://realkalashnikov-heard.vercel.app/ajustes).

**[Barra compacta](docs/short1280.webp)** · [Celular](docs/short390.webp) · [Fundo da capa](docs/mesh.webp) · [Ajustes](https://realkalashnikov-heard.vercel.app/ajustes). O menu `…` reúne repetição, aleatório, fila e estúdio. Em Aparência, escolha movimento automático, estático, flutuante ou musical.

**[Ouvir localmente](http://localhost:4191/)** · Edições no código não recarregam a aba automaticamente. Atualize a página para receber mudanças. [Barra durante o teste silencioso no Edge](docs/player-estavel.webp).

**Barra de reprodução** · [Desktop](docs/controles-1280.webp) · [Celular](docs/controles-390.webp) · [Abrir o Heard](https://realkalashnikov.github.io/heard/). O coração salva a faixa; no desktop, alterne a ordem e a repetição ou abra o estúdio. No celular, deslize sobre o título para trocar de faixa ou para cima para expandir.

[Discord local](http://localhost:4191/integracoes/discord) abre na origem fixa `127.0.0.1:4191`. A música prevalece sobre as abas e o perfil pode mostrar **Faixa A ⇢ Faixa B** durante a mistura. [Controles](docs/discord-prioridade.webp) · [Versão web](https://realkalashnikov-heard.vercel.app/integracoes/discord).

**[Automix coletivo](docs/automix-coletivo.md)** · A porta fixa 4191 recebe o modelo publicado na Vercel. [Verificação no Edge](docs/automix-4191.webp) · [Treinos](https://github.com/realkalashnikov/heard/actions/workflows/automix.yml). Receber atualizações independe de contribuir com avaliações.

**YouTube no player web:** transferências interrompidas continuam no primeiro byte faltante. Se a conexão falhar sem progresso, o servidor reduz o bloco. [Controle silencioso no Edge](docs/geme-intervalos.webp) · [Buscar Geme Baixo](https://realkalashnikov-heard.vercel.app/buscar?q=geme+baixo).

**Player nativo em desenvolvimento (após a beta.3):** o Heard retoma blocos de áudio incompletos e verifica os intervalos antes de entregá-los ao player. [Teste silencioso no Windows com três faixas completas em Opus e AAC](docs/intervalos-nativos.webp). A disponibilidade do catálogo varia por rede.

Antes de oferecer o vídeo, o player tenta outro formato de áudio compatível da mesma faixa, preservando a posição. [Geme Baixo em pausa após troca para AAC](docs/geme-aac.webp) · [Abrir busca](https://realkalashnikov.github.io/heard/?tela=buscar&q=geme+baixo).

**[Discord → Mostrar no perfil](https://realkalashnikov-heard.vercel.app/integracoes/discord)** · [Pages](https://realkalashnikov.github.io/heard/?tela=integracoes/discord) · [Ver os 11 controles](docs/discord-atividades.webp). Ative **Termo pesquisado** para compartilhar uma busca confirmada, ou **Jam** para mostrar a participação sem divulgar convites. **Mixando agora** acompanha a transição.

**Áudio direto.** O Heard verifica blocos do catálogo e tenta novamente se o servidor interromper a transferência. [Teste silencioso de Geme Baixo e Resenha 011 no Edge local](docs/audio-geme-resenha.webp) · [Buscar na Vercel](https://realkalashnikov-heard.vercel.app/buscar?q=geme+baixo) · [Pages](https://realkalashnikov.github.io/heard/?tela=buscar&q=geme+baixo).

**Tocando agora** · [Vercel](https://realkalashnikov-heard.vercel.app/tocando) · [Pages](https://realkalashnikov.github.io/heard/?tela=tocando). Com uma faixa na fila, abra a capa da barra e use **Alternar letras**. [Tudo Seu no desktop](docs/palco-tudo-seu.webp) · [Picolé no celular](docs/palco-picole.webp) · [Geme Baixo no celular](docs/palco-geme-baixo.webp). Prévias de layout com reprodução pausada.

![Tudo Seu com capa e controles à esquerda e letra sincronizada à direita](docs/palco-tudo-seu.webp)

Está com o Heard aberto na `5198` ou `5329`? [Abra o Discord na porta fixa](http://127.0.0.1:4191/integracoes/discord). O [aviso na aba antiga](docs/discord-porta-antiga.webp) abre a integração em outra aba. A sessão e a fila são próprias de cada origem.

**No celular**, toque nos créditos da barra ou de **Tocando agora** para escolher um artista, abrir o álbum ou ampliar a capa. [Buscar Geme Baixo na Vercel](https://realkalashnikov-heard.vercel.app/buscar?q=gem+baixo) · [Buscar no Pages](https://realkalashnikov.github.io/heard/?tela=buscar&q=gem+baixo).

| [Créditos](docs/geme-creditos.webp) | [Capa ampliada](docs/geme-capa.webp) | [Troca de capas sem som](docs/troca-capas.webp) |
| --- | --- | --- |
| ![Álbum e quatro artistas de Geme Baixo](docs/geme-creditos.webp) | <img src="docs/geme-capa.webp" alt="Capa em tela cheia" width="170"> | ![Prévia animada de uma troca rápida no Edge, com indicador só durante a mistura](docs/troca-capas.webp) |

**Discord em desenvolvimento:** `bun run dev` → [Discord local](http://127.0.0.1:4191/integracoes/discord) · [Conta local](http://127.0.0.1:4191/ajustes). Use exatamente `127.0.0.1:4191`. Se a porta estiver ocupada, o Heard avisa em vez de trocar de endereço. [Como aparece o serviço disponível na Vercel](docs/discord-servico.webp).

Player de música para navegador e aplicativo, com catálogo do YouTube Music, letras sincronizadas, Karaokê, Transition Studio, Last.fm e integração com o Discord.

[Abrir na web](https://realkalashnikov-heard.vercel.app/) · [GitHub Pages](https://realkalashnikov.github.io/heard/) · [Arquitetura](docs/arquitetura.md) · [Design](docs/design.md) · [Estado das entregas](docs/estado.md)

![Tocando agora com Ferrugem: capa e controles à esquerda, letra sincronizada à direita e vídeo no canto](docs/palco-ferrugem.webp)

**Tocando agora.** Procure **Você Me Vira A Cabeça**, do Ferrugem, na [Vercel](https://realkalashnikov-heard.vercel.app/buscar?q=ferrugem+voc%C3%AA+me+vira+a+cabe%C3%A7a) ou no [Pages](https://realkalashnikov.github.io/heard/?tela=buscar&q=ferrugem+voc%C3%AA+me+vira+a+cabe%C3%A7a). Toque na capa da barra. Em tela larga, a letra abre ao lado da capa. Clique num verso sincronizado para ir ao trecho. No celular, use **Alternar letras**: [com áudio direto](docs/palco-audio-celular.webp) · [com vídeo](docs/palco-ferrugem-celular.webp). O botão lembra sua escolha.

| Busca e player flutuante | Tocando agora · capa e créditos |
| --- | --- |
| ![Que Tal na barra com links para os artistas e para o álbum](docs/player-barra-1280.webp) | ![Capa de Vício Inerente com créditos e transporte abaixo e versos à direita](docs/palco-que-tal.webp) |

**Explore os créditos.** Busque **Que Tal** na [Vercel](https://realkalashnikov-heard.vercel.app/buscar?q=que+tal) ou no [Pages](https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal) e selecione a faixa. Na [barra](docs/player-barra-390.webp), toque na capa ou no título para ampliar o player. Tanto na barra quanto em [Tocando agora](docs/player-capa-390.webp), toque em **Marina Sena**, **Fleezus** ou **Vício Inerente** para abrir a página correspondente. Use **Voltar** para retornar. Capturas no Edge local.

| Letras em tela cheia | Automix · Transition Studio |
| --- | --- |
| ![Palco de Letras com versos sincronizados e miniatura discreta no topo](docs/player-letras.png) | ![Transition Studio com o final de Ferrugem e o início de Que Tal](docs/analise-integral.webp) |

**Automix coletivo.** Em [Ajustes na Vercel](https://realkalashnikov-heard.vercel.app/ajustes) ou [no Pages](https://realkalashnikov.github.io/heard/?tela=ajustes), selecione **Transição → Automix** para conferir a versão. Você recebe atualizações sem precisar importar pesos. O modelo inicial é o original do Colab. [Veja os critérios de treino e publicação](docs/automix-coletivo.md).

| [Atualizações automáticas](docs/automix-coletivo-1280.webp) | [Contribuição opcional](docs/automix-coletivo-390.webp) |
| --- | --- |
| ![Versão do Automix com o envio desligado](docs/automix-coletivo-1280.webp) | ![Uma avaliação de teste enviada após a reconexão no Edge local](docs/automix-coletivo-390.webp) |

Ative **Contribuir com o Automix** para enviar novas avaliações de pares de arquivos que você tem autorização para usar no treino. No estúdio, avalie uma mistura com **Boa transição** ou **Marcar como ruim**. São enviados a nota, medidas musicais, um código do par e os ajustes, sem áudio, títulos ou dados da conta. Desative para apagar os envios pendentes. O histórico anterior permanece no dispositivo.

**Compare o Automix pelo ouvido.** No Transition Studio da [Vercel](https://realkalashnikov-heard.vercel.app/studio) ou do [Pages](https://realkalashnikov.github.io/heard/?tela=studio), escolha duas gravações ou importe seus arquivos. Assim que as duas durações mostrarem **de áudio**, o estúdio aplica a sugestão da fila. Abra **Teste cego**, ouça A, B e C até o fim e escolha sua preferida antes de **Revelar versões**. A ordem muda a cada rodada: Automix atual, motor anterior e Crossfade simples.

| [Que Tal → Por Supuesto](docs/automix-limpa.webp) · 0,92 s sem efeitos | [Teste cego](docs/automix-teste-cego.webp) · [resultado no celular](docs/automix-teste-celular.webp) |
| --- | --- |
| ![O estúdio mantém Por Supuesto desde o início e acompanha a queda de volume de Que Tal](docs/automix-limpa.webp) | ![Três prévias embaralhadas, sem revelar qual usa o novo Automix](docs/automix-teste-cego.webp) |

Dependendo do par, o Heard pode alinhar as batidas, trocar os graves, acompanhar uma queda de volume ou [só encurtar o silêncio](docs/automix-silencio.webp). Sem análise completa, a fila [espera a música terminar](docs/analise-sem-plano.webp). A comparação precisa de áudio estéreo acessível ao navegador; se só o player do YouTube estiver disponível, use **Importar áudio**. [Medições e limites do teste](docs/estado.md#automix-por-par-de-faixas).

[Ver Letras em tela estreita](docs/letras-mobile.png). As capturas do palco e do controle vocal usam catálogo, capas e letras reais, com áudio de teste no Edge local.

| Tocando agora · passagem entre capas |
| --- |
| ![A capa de Que Tal emerge da anterior com os círculos de Automix sobre a arte](docs/palco-automix.webp) |

Os dois círculos aparecem sobre a capa ou junto da barra **só enquanto há uma mistura**. Eles acompanham o som e somem ao terminar ou interromper a passagem. [Verificação no Edge](docs/estado.md#tocando-agora-com-letras).

**Próxima e anterior.** Com Automix ou Crossfade, a troca manual faz uma passagem de até 580 ms quando as duas faixas estão prontas. **Anterior** volta à faixa anterior mesmo depois de três segundos. Se você pular com a música pausada, a nova faixa aguarda **Reproduzir**. [Ver a troca no palco](docs/palco-automix.webp) · [barra](docs/troca-barra.webp) · [celular](docs/troca-celular.webp). [Teste com a playlist de exemplo](docs/estado.md#troca-rápida-entre-duas-faixas).

**Ouvir Que Tal sem login no Windows:** [baixe o Heard para Windows x64 (beta.2)](https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.2/Heard_0.1.0-beta.2_x64-setup.exe). Em **Buscar**, digite `que tal` e clique em **Reproduzir** no resultado **Que Tal — Marina Sena, Fleezus**. A gravação tocou até **3:10** pela conexão do ouvinte, sem arquivo próprio nem servidor local. Para repetir nas condições do teste, em **Ajustes** escolha **Transição → Sem intervalo** e desligue **SponsorBlock**. [Medições do início ao fim, salto e retomada](docs/estado.md#que-tal-no-pacote-público-para-windows).

**No navegador:** toque em **Que Tal, Marina Sena, Fleezus** na [Vercel](https://realkalashnikov-heard.vercel.app/buscar?q=que+tal) ou no [GitHub Pages](https://realkalashnikov.github.io/heard/?tela=buscar&q=que+tal). Se o áudio falhar, escolha [Abrir vídeo do YouTube](docs/miniplayer-escolha.webp) uma vez. A cada música, o Heard tenta o áudio primeiro e só abre o vídeo se precisar. A escolha vale pelo dia ou enquanto a aba continuar aberta, o que durar mais, em cada site. Desative em [Ajustes → Reprodução](docs/miniplayer-ajustes.webp).

| Miniplayer dentro do Heard | Depois de arrastar pela barra YouTube |
| --- | --- |
| ![Que Tal no vídeo compacto à direita](docs/miniplayer-que-tal.webp) | ![A mesma música tocando com o vídeo à esquerda](docs/miniplayer-lado.webp) |

Use **+** e **−** para mudar de tamanho. Com o foco em **Mover vídeo do YouTube**, use as setas ou Enter para trocar de lado. Fechar o vídeo pausa a faixa. O YouTube pode exibir anúncios ou recusar a incorporação. Se tiver a gravação, use **Usar meu arquivo desta faixa**. [Teste de Que Tal até 3:10 nos dois sites, pelo vídeo](docs/estado.md#miniplayer-do-youtube).

**Ouvir uma playlist do Spotify no Windows:** [baixe o portátil com o importador (ZIP x64)](https://github.com/realkalashnikov/heard/releases/download/windows-mix-a625362/Heard-windows-x64-mix-a625362.zip), extraia a pasta inteira e abra `Heard/heard.exe`. Em **Spotify → Escolher arquivo JSON**, selecione o JSON de playlists dos seus **Dados da conta** ou o exemplo incluído no ZIP. Clique em **Buscar faixas → Tocar faixas encontradas**. No [teste do pacote publicado](docs/estado.md#playlist-do-spotify-no-portátil-para-windows), tocaram **Que Tal → Por Supuesto → Que Tal**; a última retomou em 1:36 depois de fechar e reabrir o app. [Ver a playlist salva](docs/windows-spotify-exemplo.webp).

| Ajustes minimalistas | Aplicativo nativo Windows |
| --- | --- |
| ![Tela de Ajustes limpa e direta](docs/ajustes.png) | ![Aplicativo Heard no Windows](docs/app-windows.png) |

**[Abrir Ajustes → Conta Heard](https://realkalashnikov.github.io/heard/?tela=ajustes)**. Você pode ouvir como visitante. Para guardar favoritas, escolha **Entrar com Discord**, volte à busca e toque no coração de uma faixa. A mesma conta abre essas faixas em **Biblioteca → Favoritas** em outro dispositivo. Ao sair, voltam as favoritas do visitante. [Tela de entrada](docs/conta-heard-visitante.webp) · [conta de teste em tela estreita](docs/conta-heard-celular.webp).

No Android, **[Entrar com Discord](docs/android-conta-visitante.webp)** abre a autorização fora do player, inclusive no APK sem Social SDK. Ao voltar ao Heard, **[Já autorizei](docs/android-conta-retorno.webp)** consulta o resultado; **Cancelar** mantém a escuta como visitante. [Teste no emulador](docs/estado.md#conta-heard-no-android).

## Destaques

- **Streaming direto e biblioteca local**: busque faixas, artistas e álbuns do YouTube Music, importe áudio local (MP3/FLAC/OGG/WAV/M4A), favorite faixas e continue ouvindo com **Autoplay** automático na fila. A disponibilidade de streaming depende do YouTube e da região.
- **Escolha da fonte**: em **Tocando agora → Mais opções da faixa**, você pode trocar o arquivo vinculado ou voltar ao streaming. A troca mantém a posição; uma faixa pausada continua pausada, inclusive depois de um erro de carregamento. O arquivo fica no dispositivo. [Menu da faixa](docs/troca-de-fonte-pausada.webp) · [pausa no celular](docs/troca-de-fonte-celular.webp).
- **Dolby Atmos**: o player reconhece MP4/M4A com E-AC-3 JOC e entrega a mixagem original ao sistema sem redução vocal nem efeitos estéreo. [Exemplo reproduzido no Heard](docs/amostra-joc-heard.webp). **Mixagem Dolby Atmos** identifica o arquivo; a saída depende do dispositivo. [Fontes avaliadas e configuração para distribuidoras](docs/fontes-de-audio.md).
- **Letras e Karaokê**: o palco de **Letras** dá espaço aos versos; letras sem sincronia ficam brancas e rolam manualmente. **Tocando agora** mantém a capa, os controles e letras opcionais. A redução vocal Mid-Side permanece entre faixas e recargas neste navegador ou app até você restaurar os vocais.
- **Navegação e retomada**: cada tela tem um endereço próprio. O áudio segue ao navegar; recarregar mantém a faixa, sua ocorrência na fila, a posição e a intenção de tocar. Se o navegador pedir um gesto, use **Continuar de 1:23** (com o ponto salvo da sua faixa).
- **Automix + Transition Studio**: escolha entre **Sem intervalo**, **Crossfade** ou **Automix**. No estúdio, experimente filtros, troca de graves, eco e reverb, avalie a passagem e exporte votos para treinar no Google Colab.
- **Integrações**:
  - **[Playlists do Spotify](https://realkalashnikov.github.io/heard/?tela=integracoes/spotify)**: abra o JSON dos Dados da conta, clique em **Buscar faixas** e depois em **Tocar faixas encontradas**. O Heard usa os arquivos correspondentes da Biblioteca ou o catálogo e preserva a ordem, inclusive as repetições. Você também pode salvar a playlist. [JSON de exemplo](docs/exemplo-playlist-spotify.json) · [captura com o catálogo local](docs/spotify-mix-catalogo.webp) · [captura com arquivos do dispositivo](docs/spotify-mix-arquivos.webp) · [instruções e limites do Mix](docs/integracoes.md#spotify).
  - **[Last.fm](docs/integracoes.md)**: scrobbles, histórico, perfil, curtidas, rankings e gráficos.
  - **[Discord Rich Presence](docs/presenca-e-controles.md)**: abra **[Discord no Heard](https://realkalashnikov.github.io/heard/?tela=integracoes/discord)**, clique em **Conectar Discord** e revise a permissão no navegador. Deixe **Ouvindo música** ligado para mostrar a faixa. Você também pode escolher **Explorando o Last.fm** e outras atividades. [Ver a tela de conexão](docs/discord-web.png). O serviço web usa o SDK no servidor; a exibição no perfil de outra conta ainda está em validação.
- **Windows 11 translúcido e sync local**: janela sem bordas com DWM Mica/Acrylic e sincronização de preferências entre navegador local e app Windows.

## Rodar localmente

Requer [Bun 1.4.3](https://bun.sh):

```bash
bun install --frozen-lockfile
bun run dev
```

Verificações de qualidade:

```bash
bun run typecheck
bun run lint
bun test
bun run build
```

## Aplicativos nativos

No [Windows](docs/que-tal-windows.webp) e no [Android](docs/que-tal-android.webp), **Que Tal** tocou pela busca, avançou pela régua e retomou do ponto salvo após pausa e recarga. No Android sem Discord instalado, **Conectar Discord** abriu o Chrome. No [teste Linux](docs/que-tal-linux-interrompida.webp), a busca encontrou a faixa, mas o áudio direto ficou indisponível. O Heard também abriu no [macOS](docs/inicio-macos-sdk.webp) e no [simulador iOS](docs/inicio-ios-sdk.webp), com e sem o SDK. O [estado da entrega](docs/estado.md) registra as medições por plataforma. A [beta.2 disponível para download](https://github.com/realkalashnikov/heard/releases/tag/v0.1.0-beta.2) é anterior a essas mudanças.

**Áudio no Linux:** com **Automix** selecionado, o Heard recuperou automaticamente a saída de um FLAC importado nos DEBs com e sem SDK. O arquivo tocou [depois do salto pela régua](docs/linux-deb-saida-direta-regua.webp) e [retomou na mesma ocorrência após recarga](docs/linux-deb-saida-direta-retomada.webp), com sinal medido nas duas versões. Na [busca de **Que Tal**](docs/linux-deb-busca-2465d7a.webp), o servidor retornou `503` antes de fornecer o áudio. [Medições no DEB](docs/estado.md#áudio-no-deb--2465d7a).

**Áudio nos apps Apple:** nos testes com e sem o SDK, o WAV da Biblioteca tocou no [simulador iOS](docs/ios-sdk-a625362-retomada.webp) e no [macOS](docs/macos-sdk-a625362-retomada.webp), inclusive após usar a régua e voltar à mesma ocorrência depois da recarga. A [busca de **Que Tal** no simulador com SDK](docs/ios-sdk-a625362-busca.webp) parou antes de receber áudio. [Medições por plataforma](docs/estado.md#teste-de-áudio-nos-apps-apple).

Se o sistema carregar apenas a duração, o player já pede o áudio da faixa que você escolheu tocar. Recarregar uma faixa pausada mantém a pausa. [Retomada no teste de pré-carga do Edge](docs/audio-metadados-retomada-edge.webp).

Para incluir a presença, aponte `DISCORD_SOCIAL_SDK_ROOT` para o diretório que contém `include/discordpp.h` do SDK oficial. Deixe a variável vazia para compilar só o player e as demais integrações. Use `bun run native` para que o instalador inclua a biblioteca da plataforma:

- **Windows:** `bun run native build --bundles nsis`. Para a pasta portátil, use `--no-bundle` e mantenha a DLL ao lado de `heard.exe`.
- **Linux x86_64:** `bun run native build --bundles appimage,deb`.
- **Android ARM64:** `bun run native android build --apk --target aarch64 --ci` com SDK/NDK Android configurados.
- **macOS:** `bun run native build --bundles app` em um Mac. Para **iOS**, use Xcode em um Mac Apple Silicon: `bun run native ios init` e `bun run native ios build`. São alvos preparados no código; consulte os resultados por plataforma antes de distribuir.

Veja [como conectar e verificar a presença](docs/presenca-e-controles.md). Para testar os pacotes Linux, macOS e iOS, a [matriz com e sem o Social SDK](docs/presenca-e-controles.md#repetir-a-matriz-nativa) usa a [versão 1.11.24259 do portal do Discord](docs/discord-sdk-1.11.24259.webp).

Licença: **GPL-3.0-only**. Sem telemetria.
