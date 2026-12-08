# Salto além do buffer do YouTube
## Decided
Ao soltar a régua além da fração carregada, use `loadVideoById` no mesmo iframe com a posição escolhida; compare bytes dentro da nova carga.
## Tried and ruled out
No controle isolado, `seekTo(93.22)` deu erro 5 nos dois domínios oficiais. `loadVideoById` tocou de 93,45 a 95,08 s com 10.937 → 37.648 bytes da gravação.
