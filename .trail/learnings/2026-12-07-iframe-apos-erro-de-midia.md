# Um iframe pronto pode ficar sem mídia após a busca
## Decided
Preservar o ponto solicitado; recriar uma vez o iframe da mesma gravação quando a carga falhar ou ficar sem progresso.
## Tried and ruled out
No Pages, `loadVideoById` no iframe que emitiu erro 5 chegou a buffering → unstarted com zero bytes. Conferir duração e bytes após a recarga, não só o relógio.
