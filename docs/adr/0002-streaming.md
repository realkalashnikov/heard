# 0002 — Streaming de áudio direto

O Heard prefere áudio direto por um elemento `<audio>`. O endpoint `/api/stream` resolve a faixa (Opus ou AAC) no servidor e atende `HEAD` e intervalos HTTP `Range` (`206 Partial Content`, até 1 MiB por intervalo). O app instalado usa `heardstream`. Arquivos locais não passam pelo servidor.

Se o áudio direto falhar, **Reproduzir** abre um novo decodificador para a mesma ocorrência na fila, no ponto salvo. Uma nova escolha pela busca continua criando sua própria ocorrência.

No Pages, o catálogo e o áudio são pedidos separados à Vercel. Quando todos os pedidos de áudio recebem `LOGIN_REQUIRED`, a função responde `503` e expõe `X-Heard-Stream-Error: upstream-session-required` por CORS. Um `<audio>` não expõe esse cabeçalho: na falha, a interface consulta `HEAD` para **a mesma faixa e codec**. A recusa fica em cache por 15 s na instância da função. Um `502`, uma falha de rede ou `NotAllowedError` não comprovam que falta uma sessão.

No app, o mesmo cabeçalho distingue a exigência unânime de sessão, a falha genérica ao resolver a gravação (`resolution-unavailable`) e a falha ao ler o áudio já resolvido (`media-*`). Um `503` pode ocorrer nas duas etapas. No teste do DEB, o pedido do elemento e a sonda diagnóstica têm identificadores distintos; a resposta da sonda sozinha não determina o motivo do erro do elemento.

**Abrir vídeo do YouTube** e a opção em **Ajustes → Reprodução** autorizam o [player oficial do YouTube](https://developers.google.com/youtube/iframe_api_reference), visível, com seus controles e anúncios. `heard:youtube-fallback` guarda a data local em `localStorage` para o dia e em `sessionStorage` para a aba. A abertura automática não renova a data. Desativar grava `off` e revoga a escolha nas abas da mesma origem. A recarga só restaura vídeo com `videoChoice: "youtube"` e autorização vigente. Uma sessão antiga com `official: true` volta ao áudio no ponto salvo.

Cada ocorrência nova tenta áudio. Depois de autorizado, o vídeo assume na posição atual quando o stream da ocorrência ativa falha com intenção de tocar, sem aguardar `HEAD`. Pausa, falta de gesto, erro de arquivo ou de edição licenciada não disparam a troca. SponsorBlock só é consultado para áudio direto do YouTube com metadados; `404` significa que não há trechos.

O ID do catálogo identifica a gravação; a chave da fila identifica a ocorrência. Trocar a fonte substitui apenas o decodificador. Um arquivo vinculado no dispositivo tem prioridade sobre a edição da distribuidora, que por sua vez precede o stream do catálogo. O vínculo só é salvo depois da gravação no IndexedDB. Para uma edição espacial, verifique o contêiner, mantenha-o fora do grafo estéreo e consulte a saída separadamente. [Configuração e limites](../fontes-de-audio.md).

O transporte conserva a intenção de tocar mesmo quando a mídia falha ou aguarda metadados. Vincular, trocar ou desvincular um arquivo consulta essa intenção antes de pausar o decodificador anterior. A falha também pode ocorrer durante o pré-carregamento de uma faixa pausada. O comando explícito **Reproduzir** inicia uma nova tentativa com intenção de tocar.

Ao soltar a régua além da fração carregada, o Heard pede ao mesmo iframe `loadVideoById` com `startSeconds` (ou `cueVideoById` quando pausado). Dentro da parte carregada, usa `seekTo`. A API pode enviar `PAUSED` da carga antiga antes de iniciar a nova; isso não deve alterar a intenção salva. O contador de áudio decodificado pode recomeçar a cada carga; a verificação compara duas amostras da gravação no trecho solicitado.
