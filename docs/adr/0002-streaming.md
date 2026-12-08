# 0002 — Streaming de áudio direto

O Heard prefere áudio direto por um elemento `<audio>`. O endpoint `/api/stream` resolve a faixa (Opus ou AAC) no servidor e atende `HEAD` e intervalos HTTP `Range` (`206 Partial Content`, até 1 MiB por intervalo). O app instalado usa `heardstream`. Arquivos locais não passam pelo servidor.

Se o áudio direto falhar, **Reproduzir** abre um novo decodificador para a mesma ocorrência na fila, no ponto salvo. Uma nova escolha pela busca continua criando sua própria ocorrência.

No Pages, o catálogo e o áudio são pedidos separados à Vercel. Quando todos os pedidos de áudio recebem `LOGIN_REQUIRED`, a função responde `503` e expõe `X-Heard-Stream-Error: upstream-session-required` por CORS. Um `<audio>` não expõe esse cabeçalho: na falha, a interface consulta `HEAD` para **a mesma faixa e codec**. A recusa fica em cache por 15 s na instância da função. Um `502`, uma falha de rede ou `NotAllowedError` não comprovam que falta uma sessão.

Se havia intenção de tocar e a recusa foi confirmada, a web passa a ocorrência ao [player oficial do YouTube](https://developers.google.com/youtube/iframe_api_reference), visível, com seus controles e anúncios. Sem diagnóstico conclusivo, a pessoa pode escolher **Tocar aqui com YouTube**. O widget recebe o ID original; o Heard usa os eventos e a posição do player para controlar pausa, busca, retomada e fila. Se o YouTube proibir a incorporação, continua disponível **Abrir no YouTube Music**. O áudio do iframe não passa pelos efeitos do Heard. SponsorBlock só é consultado quando há metadados de áudio direto; `404` significa que não há trechos.

Ao soltar a régua além da fração carregada, o Heard pede ao mesmo iframe `loadVideoById` com `startSeconds` (ou `cueVideoById` quando pausado). Dentro da parte carregada, usa `seekTo`. A API pode enviar `PAUSED` da carga antiga antes de iniciar a nova; isso não deve alterar a intenção salva. O contador de áudio decodificado pode recomeçar a cada carga; a verificação compara duas amostras da gravação no trecho solicitado.
