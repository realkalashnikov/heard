# Medir depois do volume do deck
`readOutputRms` observa o ganho final do deck: o controle com volume zero avançou e decodificou 57.344 bytes sem emitir sinal. Medir antes do volume aprovaria uma saída muda.
Sem o grafo estéreo ativo, reporte saída não medida. Criar um grafo para medi-la mudaria a própria saída e perderia os objetos de uma edição JOC.
