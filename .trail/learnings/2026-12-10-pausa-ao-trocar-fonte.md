# Uma falha de pré-carregamento não dá play
`Transport.wantsPlayback()` conserva a escolha do ouvinte; `error` pode aparecer numa sessão pausada ou tocando.
Leia a intenção e a posição antes de pausar e substituir o deck. Só uma tentativa explícita de reproduzir força `playing: true`.
