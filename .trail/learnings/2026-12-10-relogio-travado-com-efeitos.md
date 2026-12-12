# Um arquivo em buffer pode permanecer em silêncio com os efeitos ligados
No DEB, o mesmo FLAC de 120 s ficou em 0:00 no Automix e tocou após régua e recarga em Sem intervalo, com RMS de 0,0663. O `503` da busca é independente.
Recupere a saída com outro elemento para a mesma ocorrência e posição, sem mudar a preferência. Teste também a pausa: três segundos sem avanço só indicam falha quando o transporte deve tocar.
Em `2465d7a`, o monitor real do DEB confirmou a recuperação automática em Automix nos três trechos, com e sem SDK. O teste da busca continuou reprovado pelo `503` na resolução.
