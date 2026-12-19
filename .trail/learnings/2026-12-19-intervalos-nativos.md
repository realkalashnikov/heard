## Decided
Em `heardstream`, um 206 pode terminar sem erro antes do último byte. Confira intervalo, comprimento e ETag; a fixture fecha o socket cedo, sem Content-Length, para testar a retomada exata.
## Watch out
Uma execução de FFmpeg com sucesso também ocorreu antes da mudança. Ela não prova que pausas espontâneas foram eliminadas nem testa o Android físico.
