# Aguardar o iframe sem interromper um anúncio
## Decided
Um atraso após `onReady` só oferece nova tentativa; reservar a recriação automática para erro de mídia explícito.
## Tried and ruled out
No Pages, *unstarted* durou mais de 20 s durante um anúncio: `pauseVideo` o interrompeu aos 13,30 s e impediu a retomada da gravação.
