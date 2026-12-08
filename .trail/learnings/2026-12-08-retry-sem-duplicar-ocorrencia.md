# Reabra o áudio direto sem criar outra ocorrência
## Decided
No retry, remonte o deck com a chave e a posição atuais. Com duas cópias da faixa, verifique a fila inteira e o início enviado à presença após reconectar.
## Tried and ruled out
`append(track, true)` recuperava o áudio, mas trocava a chave, alterava a fila e reiniciava o relógio no perfil.
