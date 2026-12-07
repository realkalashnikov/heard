# Busca de posição no player oficial
O iframe chegou a 1:33 sem decodificar áudio e depois emitiu `onError(5)`. Recupere só o erro de mídia durante a busca, uma vez, no mesmo ID e posição.
Não use a posição da régua como prova de retomada: confira o áudio decodificado da gravação antes e depois, inclusive após recarga.
